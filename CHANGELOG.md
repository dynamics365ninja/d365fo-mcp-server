# Changelog

Notable changes per release. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions are
[semantic](https://semver.org/) with the caveat noted under *Versioning* below.

This file starts at v1.0.0 (first public release, 2026-07-21). Entries before
2026-08-08 were reconstructed from git history and release tags — they name what
changed and why it mattered, but they are a summary, not an exhaustive log. Run
`git log v1.7.0..v1.8.0` for the complete set.

**Add an entry in the same PR as the change.** Put it under `[Unreleased]`; the
release PR moves the block under a version heading. A change nobody can find is
indistinguishable from one that never shipped — nine releases went out in the
first three weeks with no human-readable notes at all, which is why this file
exists.

## Versioning

Minor versions carry behavioural changes to the MCP tool surface (tools added,
merged or retired; parameter contracts changed). Patch versions are fixes that
do not move that surface. Because the tool surface *is* the API here, a
consolidation that retires a tool name is a **breaking change for any prompt or
instruction file that named it**, even though the version only moves a minor —
those are called out explicitly below.

---

## [Unreleased]

### Fixed

- **`get_object_info` for a data entity shows the names of its data sources.** The list had
  only their tables, so a table that is joined twice appeared twice under the same name
  (`DimensionSetEntity, DimensionSetEntity`), and the names that the field mappings use were
  not in it. It now says `DimensionDefaultShipFromDAVS (DimensionSetEntity, …)`, with the table
  in brackets when it differs from the name. The reply without the C# bridge already had
  both.
- **`get_object_info` for a data entity shows its keys with their fields.** The C# bridge read
  them from a property that an entity does not have, so the reply had no keys and the XML had
  to be opened to see what identifies a record. It now lists every key, for example
  `EntityKey (primary): CustomerAccount, FromDate`. Without the bridge, the reply shows the
  fields of the primary key, not only its name. Rebuild or update the C# bridge to get the
  list of keys.
- **`get_object_info` for a data entity shows its ranges, and how and on which fields its data
  sources are joined.** That needed the XML before. Each joined data source has a line below its
  parent: `SalesLine (inner join): ProjItemTrans.ProjTransIdRef = SalesLine.ProjTransId`. An
  outer join that an inner join below it needs says `match required`. Each range has a line,
  such as `InventJournalTable.JournalType: Movement`; one that only affects an outer join is
  marked "does not limit the records". Rebuild or update the C# bridge; without that the
  reply has only the type of each join.
- **`get_object_info` shows which fields of a data entity or view are computed, by which
  method, and which entity fields are virtual.** The code read a property that they do not
  have, so they looked like mapped fields without a source. An entity now says `IsOverdue →
  computed by computeIsOverdue()` or `Comment → virtual (not in the database)`, and, with
  the bridge, names the `find_references` call for the places that use it; a view lists them
  with the method, or `SysComputedColumn::name`, in the column "Method" (was "Data Method").
  Update the C# bridge to get this; without the bridge, run the extraction again. No
  re-index is needed.

## [1.29.1] — 2026-12-31

Updating the package is enough: the C# bridge and the symbol index are the same as in 1.29.0.

### Added

- **`validate_code` finds most compile errors before the build.** About 250 small defects
  were compiled with xppc to see which ones no rule reported. It now catches 242 of the
  249 that the compiler rejects or warns about, instead of 21: 169 with `mode="syntax"`
  and 73 with `mode="references"`, which needs the symbol index. An error that depends on
  the type of a longer expression is still left to the build. None of the 109,434
  shipped files with X++ gets a new error. New rules: MOD002 (modifiers that exclude
  each other), MTH001–004 (parameters, `new`/`typeNew`, static and abstract methods,
  display and edit methods), RET001 (return values), ATTR004 (`[DataMember]`,
  `[Replaceable]`), STM001–005 (`switch`, misplaced `break`/`continue`/`retry`, a `;`
  after `if (…)`, a thrown text, `catch` after `finally`), STR001 (index into a string),
  SEL022 (two `firstonly` hints, field lists of `insert_recordset`, system fields in
  `update_recordset`), VAR002 (`var x = null`), EXT002 (what an extension class cannot
  contain), COC007 (name and arguments of `next`), EVT004 (header and intrinsics of event
  handlers). CS001 also reports the `?.` operator.
- **`validate_code(mode="syntax")` follows the statements of a method.** New rules: STM006
  (code that never runs), VAR003 (a variable declared again in an inner block, a changed
  `const`), TYP003 and TYP004 (a text assigned to a number, operands and `case` values of
  the wrong type, a lost precision), LEX001 (a missing `;`, an unclosed bracket or string,
  a wrong date), SEL023 and SEL024 (field lists, joins and clauses of `select`) and MTH005
  (`super()` and `prmIsDefault()` in the wrong place). RET001 checks every path through
  the method, and STM005 a `return` in `finally`.
- **`validate_code(mode="references")` checks what a class and its calls bind to.** The
  new finding `class-target` covers the base class, interfaces and overrides: a final base
  class, another signature or access, abstract and interface methods left out.
  `call-target` covers calls: private and protected members, wrong arguments, `::` on an
  instance method, `new` of an abstract class, a name nobody declares, extensible enums
  used as numbers, unknown macros, table indexes and set-based statements on a map.
  `coc-target` also reports a wrapper with another access modifier and an internal target,
  `handler-target` a pre or post handler without `XppPrePostArgs`. With
  `GROUNDING_ENFORCE` these errors block a write, like the other reference errors.
- **COC004 reports a Chain of Command method that never calls `next`.** It reported a
  conditional or a second `next`, but was silent when there was none. It asks the symbol
  index whether the extended type has the method, so a new method of your own is left
  alone.
- **`get_knowledge(kind="error")` and the build output explain about 750 compiler
  messages.** The message is recognised by the text the compiler uses, and the fix names
  the class, method and type from your message, and says which `validate_code` mode
  reports it without a build. Before, 238 of the 249 messages we tested got no advice.

### Fixed

- **`run_systest_class` no longer calls a run that hung a failed test.** When
  `SysTestConsole.<version>.exe` wrote no result in five minutes, the reply said "Tests
  failed". The tool now runs the next SysTestConsole of the install, starts with that one
  from then on, and says that no test ran when none of them answers.
- **Several replies no longer mislead.** `validate_code(objects=[…])` finds a menu, macro,
  data entity, service, configuration key, tile, KPI or security policy by its bare name.
  `validate_code(mode="references")` no longer says "all 0 reference(s) verified".
  `prepare(mode="create")` names only the readers and scaffolds that exist for the type, and
  `prepare(mode="change")` on an `*-extension` says how to get the create contract.
  `get_object_info` shows that a class is an interface. `d365fo_file(action="generate")`
  points to `create` for a type it cannot preview.
- **`prepare(mode="create")` suggests the EDT that existing fields of the same name use.** It
  only looked for EDTs with a similar name, so `CustGroup` got `SysGroup` and `TaxGroup` and
  not `CustGroupId`.
- **A scaffolded report defines its contract parameters the same way in both places.** The RDL
  allowed an empty value and had the type `String` for every parameter; the parameter of the
  report object did not. Now text and dates may be empty in both, and the RDL has the real type.
- **A method whose attributes go over several lines gets its documentation and keeps its
  indentation.** `[`, one attribute per line and `]` were read as the start of the method, so
  the `///` comment was left out (an xppbp finding) and the signature moved one level in. The
  same attributes are now laid out as in shipped code.
- **`get_object_info` on a table shows more:** the enum of an enum field, the field groups,
  the alternate key, the table type, the configuration key, the title fields and the
  replacement key. A table with more than 12 field groups lists their names only;
  `options:{"compact":false}` adds the fields.
- **`get_object_info` reads `includeCocTemplate`,** the option its own hint recommends for a
  method. It was dropped before the method was read. The template names the object with
  the function for its kind (`tableStr`, `viewStr`, `dataEntityViewStr`, `mapStr`) and gives
  the wrapper the access of its target; without `protected` it did not compile. A method of
  a map gets a template too.
- **The best-practice step of a build names the objects xppbp does not check.** Only
  `run_bp_check` said so.
- **Advice in generated code is correct:** the event handler points to `DataEventHandler` for
  more table events, the test scaffold asks for a `TestEssentials` reference only with the
  attributes that need it, and raw texts are named as placeholders for labels.
- **`prepare(mode="create")` offers only labels the model can use** and no longer looks for
  words like "over".
- **`get_knowledge` puts the topic first whose keyword is the whole query.** "data contracts"
  answered with SSRS reports and "string functions" with data types.
- **`members="names"` shows whole signatures.** Inherited methods and those with a macro, an
  attribute list or parameters over several lines had a cut-off signature or none; the
  symbol index now completes them.
- **Creating a table names every property it set by itself,** read from the finished file. The
  reply listed five of them.
- **The contract of a scaffolded report starts its members lower case,** so a parameter
  `CustGroupId` no longer gives `CustGroupId CustGroupId`. The code that reads the
  parameters is a comment until the query is written, so xppbp no longer reports a
  `BPLocalVariableNotUsed` for each of them.
- **Methods are always one blank line apart in the editor.** The methods a form pattern
  brings and those of XML sent in `xmlContent` could follow each other directly, and a table
  created with `properties.methods` got two blank lines. The blank line is now always at the
  end of the method's source, where Visual Studio keeps it, and no longer also between the
  `<Method>` elements, where it never is.
- **Deleting a data entity also removes the X++ a build generated for it**
  (`bin/GeneratedXppSource`). No build removes that file.
- **`run_bp_check` counts the objects xppbp cannot check** in the new result field
  `notCheckable`. Only the text named them.
- **`run_bp_check` says where a finding of severity Information is.** Those lines of xppbp
  were not read, so the reply could only count the rule and had no path for it.
- **`prepare(mode="create")` finds similar objects by whole words:** a name with "Live" got
  `RetailDeliveryMode` as an example.
- **Smaller corrections:** `delete` offers an undo only in a git repository, a create with
  `addToProject=false` no longer asks for the project entry, a search for several labels says
  once that the search budget is used up, a preview from `d365fo_file(action="generate")`
  points to `create` instead of a list of manual steps, security duties ending in Enable,
  Review, Submit, Inquiry, Configure or Duty get no naming warning, and the overview group of
  a DetailsMaster form is bound to a field group only when it holds all its fields.
- **XML001 no longer asks for an alternate key on a TempDB or InMemory table.** 1,766 of the
  1,933 temporary tables in Application Suite have none.
- **Kernel types are no longer reported as unknown.** `validate_code(mode="references")`
  warned about variables of `XppPrePostArgs`, `DataEventArgs`, `RecId`, `FormBuildControl`
  and 285 other kernel types, which have no AOT file. It now knows all that shipped code
  uses.
- **Compiler errors no longer get the advice of another error.** The lookup compared single
  words, so two lock hints on one select were answered with "Add forupdate". An exact match
  with the compiler's text now comes first.
- **Wrong advice in the error help is corrected.** It recommended `int2Enum()` and the
  `?.` operator, which X++ does not have, asked for a byte order mark that shipped object
  files do not have, said that `next` may be left out when you replace a method (only
  `[Replaceable]` methods allow that), and named knowledge topics that do not exist.
- **The event handler topics state what the compiler accepts.** A sender or args parameter
  of a specific type does not compile, `parmValidateResult()` is on `ValidateEventArgs`
  and not on the declared `_e`, a post handler may return a value, and an extension of a
  form can handle its events in instance methods. `coc-authoring` lists what an extension
  class cannot contain.
- **Label references keep the label file when the label's name starts with it.** `labels`,
  `prepare` and label reuse gave `@DMFRecordStatus` for the label `DMFRecordStatus` of the
  file `DMF`. No such label exists, the reference is `@DMF:DMFRecordStatus`. This concerned
  18,428 shipped labels in 239 files, and your own if they start with the file id. The short
  form is now used only for the numbered ids of AX 2012 (`@SYS67433`).
- **Replies name what was left out or cannot be known.** Creating a table lists the fields
  put into `AutoReport` and `AutoLookup`. `add-relation` without `relationOnDelete` says that
  the relation has no `OnDelete`, which xppbp reports, and how to set it. `find_references`
  for a menu item no longer calls an empty answer complete, and names
  `security_info(mode="coverage")` for the privileges. A create without a project names the
  setting `workspace.projectPath`.
- **Suggestions are usable.** `prepare(mode="create")` no longer offers whole sentences as
  reusable labels. `search` without a match no longer offers longer names, which cannot match
  either, and terms of two or three letters.
- **`prepare(mode="create")` accepts the base name of an extension.** With
  `objectType="enum-extension"` and the name of the enum it asked to pass the base name and
  then reported that name as taken and the base as missing. The same applied to table, form
  and EDT extensions.
- **`get_object_info` shows what an enum, EDT, form or data entity extension contains:** added
  values, controls and data sources, and changed properties. Before, it listed only names.
- **A `NoYes` field reuses an existing label with its text.** The label of the kernel enum
  could not be compared, so a new label was always created with a warning.
- **`security_info` knows what grants a data entity.** `mode="coverage"` for an entity lists
  the privileges that grant it with their duties and roles, found by the entity's name, and
  says which privileges it read. Before, it reported that no menu item opens the entity.
  `mode="artifact"` lists the entities and tables a privilege grants, and for a role or duty
  also the privileges and entry points below it, as `includeChain` promised.
- **A new data entity gets OData names in Microsoft's form, and the reply names them.**
  `ContosoRentCategoryEntity` gets `ContosoRentCategory` and `ContosoRentCategories` instead
  of `ContosoRentCategoryEntity` and `ContosoRentCategoryEntityCollection`, an ending that
  none of 2,453 shipped entities has. `publicEntityName` and `publicCollectionName` still
  set them, and are now in the documented properties.
- **`labels(action="info", model=…)` names a label file that has no labels yet** instead of
  saying that there is none and asking for a new index.
- **`bpCheck` of `d365fo_file` works.** The documented option was dropped before it was read:
  `create` ignored it without a word, and `modify` called it unknown.
- **`get_object_info` on a table shows its delete rules:** the delete actions, `FormRef`,
  `OperationalDomain` and, with `relations`, the `OnDelete` of each relation.
- **`get_knowledge` explains delete rules:** `OnDelete` of a relation or a delete action, which
  of the two to use, and why both together do not build.
- **Reviewing changes says when the model is in another place than the repository.**
  `get_workspace_info(changes=true)` and `analyze_code(mode="impact")` name the repository
  they read, and say that changes of the model are unknown if it is not in there. Before,
  "No AOT object changed" could describe another project.
- **`validate_code` says when it had no reference to check in an XML object** instead of
  reporting that all 0 references were verified, and gives the number for the others.
- **New XML files have `i:type` and `i:nil` indented as Visual Studio does,** one tab deeper
  than the element. Forms and tables had two, so the first edit changed untouched lines.
- **Smaller corrections:** `modify-property` lists `FormRef`, a scaffold no longer says that
  the whole task is complete, `analyze_code(mode="implementations")` takes the access and
  `super()` from its examples, and the topic `security` covers permissions on data entities.
- **Labels of business events are no longer taken for unused.** `[BusinessEvents]` takes its
  label ids without the `@` (`'ContosoExt:RentClosed'`). `labels(action="delete")` did not
  see such a use and deleted the label, `rename` left the attribute on the old id, and the
  audit listed the label as unused.
- **Generated `find`, `exists` and `findRecId` document their parameters and result,** and
  `prepare(mode="create")` finds similar business events and data entities.
- **`get_object_info` on a report names the source of each field and the report's own
  parameters.** The column *Data Field* was always empty.
- **`add-method` says when it replaced a method that was there,** and the report scaffold
  gives an example with a parameter of its own contract.
- **`run_systest_class` remembers which SysTestConsole hangs.** A versioned binary that hangs
  cost five minutes in every new server session. The server now starts with the one that
  works, until the binary is updated or 30 days have passed.
- **The `systest` scaffold writes only the tests asked for.** With `testMethods` it added
  `testRejectsInvalidInput`, and it spoke of an instance also for static methods.
  `prepare(mode="test")` shows the ATL option in the form that works.
- **Deleted objects leave the index at the next start or `update_symbol_index(model)`, also after
  a full build.** A full build stores the files of a custom model relative to
  `PackagesLocalDirectory`, but only full paths were checked. `search` kept listing a deleted
  object, marked STALE for its exact name, and `validate_object_naming` reported the name as
  taken. A deleted label file is reported once, not at every start. A model with no source on
  this machine keeps its objects. No new build is needed.
- **The events of a table are the real ones.** `extension_info` listed `onInitValue`,
  `onInitialized` and `onValidatedInsert`, which do not exist, and left out the events before
  a write (`Inserting`, `ValidatingWrite`) and those of a field. For a table that is not in
  the index it now says so instead of "No event handlers found".
- **`get_knowledge` explains delegates that return a value** (`EventHandlerResult`), and gives
  an entry once when two of the `topics` mean it.
- **`analyze_code(mode="api-usage")` says when its list was cut** at 200 references.
- **`get_knowledge` answers an id with that entry.** `sysoperation-ui-attributes` was answered
  with `sysoperation`, and `SysOperationGroupAttribute` was called undocumented although its
  short name is a keyword. In a call with several `topics` each entry is given once.
- **`labels(action="search", exact=true)` lists the labels your model can use first,** those in
  `SYS` before the others, and marks the rest with ⚠️ as the normal search does. With many
  matches the `SYS` labels were left out.

## [1.29.0] — 2026-12-31

Update all servers that share a symbol index together (see *Breaking*). Then rebuild the C# bridge
(`d365fo-mcp update` offers it), extract the metadata again and rebuild the symbol index: several
entries below take effect only then, and each of those says so.

### Breaking

- **Update all servers that share a symbol index together; 1.28 and older cannot use an index
  that this version has opened.** All security grants are now in one table, `security_grants`,
  instead of `security_duty_privileges` and `security_role_duties`. An existing index is changed
  when a server opens it, without a re-index. An older server then finds no duties and roles in
  it, or fails with "no such table" if it was running during the change. What it re-indexes
  loses grants for all servers, until a current one indexes that duty, role or extension again.
  To go back to an older version, build the index again.

### Added

- **Six new `validate_code` rules catch X++ and metadata that the compiler rejects or reports.**
  `INT002`: an abstract method or a delegate that ends with `;` instead of an empty body, which
  stops the build with "'{' expected". `SEL019`: two of `forupdate`, `optimisticlock`,
  `pessimisticlock` and `repeatableread` on one buffer, which are mutually exclusive.
  `XML013`: a table index, enabled or not, with a field that has `SaveContents = No`.
  `MOD001`: the `client` or `server` modifier. Both are compile errors from 10.0.50 on.
  `SEL021`: `group by` or `order by` in an `update_recordset`. `SEL020` (warning): an
  `update_recordset` that sets a field from an aggregate of a joined table, which the 10.0.50
  best practice check reports (BPErrorAggregateFieldInUpdateRecordsetSetting). The error rules
  report nothing in the code shipped with 10.0.50.

- **Cues, cue groups, aggregates and business skills are indexed, searchable and readable.** The
  build did not extract `AxPartCue`, `AxPartCueGroup`, `AxAggregateMeasurement`,
  `AxAggregateDimension`, `AxAggregateDataEntity` and `AxSkill`, so the server could create these
  objects but not find them. `search` takes the types `cue`, `cue-group`,
  `aggregate-measurement`, `aggregate-dimension`, `aggregate-data-entity` and `skill`, and
  `get_object_info` has the new `objectType` values `cue` (a cue or a cue group), `aggregate`
  (all three aggregate kinds) and `skill`. Re-extract the metadata and rebuild the index to find
  the shipped objects; reading one by name works without it.

- **Three new knowledge topics: `computed-columns`, `ai-tools-custom-api` and
  `business-logic-idioms`.** The first covers `SysComputedColumn` in views and entities,
  including that the method runs at synchronization and not per row. The second covers X++
  classes that agents call as Dataverse Custom APIs (`ICustomAPI`). The third covers the
  helpers shipped code uses most: country checks, refreshing the caller, marked records, the
  current worker, unit conversion. They were chosen by how often shipped code uses them, and
  every example was compiled. `caching` gains `SysTransactionScopeCache` and `error-handling`
  the standard retry of transient connection errors.

- **A server refuses a symbol index that has a change it does not know.** Before, an older
  server opened an index that a newer one had changed, answered "0 roles" from tables that had
  moved, and wrote to the file. The index now stores the names of such changes. A server that
  does not know one does not use the file and names the change: update that server, or give it
  its own index (`DB_PATH`). A downloaded index with an unknown change does not replace the
  local one. 1.28 and older do not check. No re-index needed.

- **`d365fo_file(action="create")` writes workflow providers.** New object types
  `workflow-participant-provider`, `workflow-hierarchy-provider`, `workflow-queue-provider` and
  `workflow-due-date-provider`; before, the create was refused and the XML had to be written by
  hand. `properties`: `providerClass` (required), `label`, `helpText`, `associationType` and
  `workflowTypes`, the workflow types that may use the provider. Without `workflowTypes` it is
  offered for all types, and the reply says so. `get_knowledge` (topic `workflow`) names the
  interface each kind implements.

- **`get_workspace_info` says which database sync the last UDE deploy asked for.** The
  `## UDE environment` section said that the last deploy ended and when, but not whether
  it synced the database, so a field missing online could not be told from one that was
  never synced. A new `Sync requested` line says none, full, whole modules, or the objects
  by name (`only these objects - Tables: ContosoRentTable`, the first 10, then a count).
  It is read from the environment's own package record (`msprov_fnopackage`), so it covers
  deploys from Visual Studio too. It states the request; the `Last deploy` line above says
  whether that deploy succeeded. The line is left out when the record cannot be read
  within 3 seconds, or when the environment's operation history has no correlation ID to
  match it by; the other lines stay. Nothing to configure.

- **New setting `MODEL_SCOPE` limits `search`, `find_references` and `extension_info` to the
  custom models one project uses.** One server can read several custom repositories while a
  project uses only some of them, so extensions and references from the other projects'
  models crowded its answers. Set `MODEL_SCOPE` (config `environment.modelScope`) to that
  project's models in its own MCP server env: results from custom models outside the list
  are left out, and the answer ends with one line counting them and naming their models.
  Microsoft and other standard models are never filtered. `find_references` filters only
  when it reads the symbol index: with a cross-reference database it lists every model. It is a setting, not a tool
  parameter, so it costs nothing in the tool schemas. Empty (the default) changes nothing.
  No reindex needed.

- **The server says when the cross-reference database does not cover your custom models.**
  With no `xppConfigName` the bridge takes the newest XPP config on the machine, and with
  several environments on one machine that can be another environment's database. Its
  answers then left the custom models out without a word (one where-used returned 16
  extensions where the code had 21). The server now reads the database's `[Modules]` once
  (new bridge call `listXrefModules`, and the same list from an xref SQLite export), caches
  it, and compares it with the custom models (`CUSTOM_MODELS`, auto-detected ones and
  `D365FO_MODEL_NAME`, matched by model or package name). A missing model is logged at
  startup and shown in `get_workspace_info` (diagnostics always, compact output when one is
  missing). `doctor` reports it for an xref SQLite file. Every `find_references` and
  `extension_info` (`coc`, `events`) answer from that database carries a warning naming the
  missing models, and `find_references` adds the symbol index's matches in exactly those
  models, read from the full method source. No reindex needed. Restart to load the new
  bridge.

- **`find_references` without a cross-reference database can search whole methods, not
  only their first ten lines (opt in with `index.methodSourceFts`, then rebuild the
  index).** The fallback matched `symbols_fts`, which indexes the ten-line
  `source_snippet` preview, so a call or field use further down a method was invisible: on
  an installation with several custom repositories it found 0 of 4 callers of one class and
  1 of 19 uses of one field. The full body was already stored in `symbols.source` but not
  searchable. The new setting `index.methodSourceFts` (`METHOD_SOURCE_FTS=true`, off by
  default) adds a second FTS table, `symbols_source_fts`, over that column. It is a separate
  table so name searches keep their size and speed. A full build fills it (or drops it when
  the setting is off), and triggers keep it in step after that. `find_references` searches it
  once it is filled and says so in its source line. Its zero-result text no longer blames
  the ten-line preview then, and otherwise names the setting. The database grows by about
  0.25 bytes per byte of method source, roughly 0.15 GB for a full standard + custom index.

- **Code inside forms is indexed, so a where-used without a cross-reference database finds
  calls made from forms. Re-extract and rebuild the index to get it.** `indexForms` stored
  only the `form` row. The form-level methods were parsed with their source but never
  stored, and the methods of data sources, data source fields and controls were not even
  read, although much custom logic lives there (`validateWrite` on a data source,
  `modified` on a field, `clicked` on a button). The shipped `SalesTable` form alone has 186
  form methods and 511 data source, field and control methods. The parser now also reads
  `SourceCode > DataSources > DataSource (> Fields > Field)` and
  `SourceCode > DataControls > Control` methods. The index stores every form method as a
  `form-method` row (parent = the form, or `Form.DataSource`, `Form.DataSource.Field`,
  `Form.Control`, kind in `tags`) with its source, through `writeFormSymbols`, so the full
  build and `update_symbol_index` both keep them. The type is not `method` because a form
  often shares its name with a table. `find_references` searches them.

- **New `d365fo_file` modify operation `remove-part` takes a part (FactBox, info part or form
  part) out of a form's or form extension's `<Parts>`.** It is the counterpart of `add-part`:
  until now a part could be added but removing one meant hand-editing XML. `partName` names
  the part. The menu item it opened is left alone. On a form extension only the parts the
  extension adds can be removed, and a base-form part is refused with that reason. A name
  that is not there is refused with the parts that are. A `<Parts>` left empty is written as
  `<Parts />`.

- **A data entity's joined data source can select just the columns you name.**
  `add-data-source` on a `data-entity` now takes `dynamicFields=false`, which leaves
  `DynamicFields` out (= No) instead of always writing `Yes`, so the joined table no longer
  pulls every column into the view. `add-query-field` now accepts `objectType="data-entity"`
  and appends the `<AxQuerySimpleDataSourceField>` to the root or joined data source of the
  entity's `ViewMetadata` (idempotent; a data source with `DynamicFields=Yes` is reported and
  nothing is written; BOM, indentation and line endings are kept). `add-field` on an entity
  now adds that query field itself when the data source it maps to has `DynamicFields` off,
  and `remove-field` already removes it again. Before, a hand edit of the XML was the only
  way to get this. The op-spec text for `add-data-source` and `add-query-field` says so.

- **A security privilege can grant Invoke on a data entity's methods.** New `entityMethods`
  param on `add-data-entity-permission`, and `properties.entityMethods` next to
  `properties.dataEntity` on `create(objectType="security-privilege")`. Each method gets an
  `<AxSecurityDataEntityMethodPermission>` with the grant 529 of the 562 shipped ones carry
  (Invoke with Correct, Create, Delete, Read and Update). Before, `<Methods />` was always
  written empty, so an OData action on an entity stayed out of reach without hand-written XML.
  On an entity the privilege already grants, only the methods it does not list yet are added;
  the entity's own grant changes only when a different `accessLevel` is sent. A name that is
  not an X++ identifier is refused.

- **Label where-used works without the cross-reference database, for the custom models.**
  `find_references` on a label id (`@SYS123`, `@ContosoExt:Name`) used to stop with "requires
  the cross-reference database" when there was no DYNAMICSXREFDB and no xref SQLite export.
  It now reads the files the index holds for the custom models (up to 25,000), finds the id as
  a whole token in metadata and X++ code, and lists the objects by AOT type with the property
  or code line that uses it. The answer says it is partial: standard models are not searched.
  `scope="standard"` keeps the old answer. With the xref database nothing changes.

- **`find_references` can list only the references from X++ code, or only those from
  declarative metadata.** New `referencedFrom` (`all`, the default, `code` or `metadata`). On
  a heavily used table most of a where-used reply was metadata (form data sources,
  relations, EDT and entity mappings), and a caller asking which code uses it had to read
  past all of it. With the xref database the filter is exact: code and metadata are counted
  apart, the Total is the kept side's total, the whole `limit` goes to that side, and a line
  says how many references from the other side were left out. Without the xref database,
  `metadata` says it cannot be answered instead of reporting zero, and `code` leaves out the
  form data sources and menu placements, which are metadata. To fit the tool-schema budget,
  the `ownerName` and `targetName` descriptions are shorter. The scoping rule they repeated
  stays in the tool description.

- **`validate_code` flags a data entity without a class declaration (ENT002, error) and a DMF
  staging table whose alternate key leaves out the entity key (XML012, warning).** ENT002 fires
  on an `AxDataEntityView` with no `<SourceCode><Declaration>` or an empty one, and its fix
  gives the `public class <Entity> extends common` line to add. None of the 5,995 shipped
  entities lacks one. XML012 runs on entity XML (`codeType="xml-any"`): it reads the staging
  table the entity names from the packages roots and warns when no alternate key there holds
  every entity key field (DataAreaId, RecId and Partition left aside, parameters entities
  exempt). Two different records then collide in staging with "The record already exists".
  On shipped metadata it fires on 37 of 4,743 entities with a staging table. A staging table
  that is not on disk is no finding.

- **`add-field` on a data entity also adds the field to the entity's staging table.** When the
  entity has data management enabled and its staging table is in the same model, the new field
  (mapped or unmapped) gets a staging field with the type of the table field it maps to, or the
  type it declares, resolved the same way the staging table create resolves its fields. Before,
  only the entity got the field, and DMF import and export of that column failed until someone
  added it to the staging table by hand. A type is never guessed: when it cannot be resolved, or
  the staging table is somewhere else, nothing is written and the reply says what to add.
  `autoCorrect=false` keeps the call to the entity. A key field gets a reminder to add it to
  `StagingIdx` and the `DataEntity` relation.

- **`d365fo_file(action="modify")` now reaches the methods of a form data source field
  (`methodName="ContosoRentHeader.RentDate.modified"`).** `remove-method` refused these names,
  `add-method` on one that exists sent it to the bridge (which adds a second copy instead of
  updating it), and `replace-code` scoped to one found nothing, because the scope split the name
  at the first dot. Now an existing field method is updated in place and removed on the XML (its
  `<Field>` holder goes with its last method), `replace-code` edits only that method, and a new
  one is written to the XML when no bridge is running, after checking that the data source exists
  and lists the field. With a bridge, a new field method still goes through the bridge.

- **`d365fo_file(action="modify", operation="move-object")` moves an object into another custom
  model.** New operation with parameter `targetModel`. It is a dry run unless `dryRun:false`. It
  moves the file into the target model's Ax* folder, removes the entry from the source model's
  projects and adds one to the target model's project when it has exactly one. Before anything
  is written it reads the files on disk: the types and label files the object uses from custom
  packages the target does not reference, and code in other custom models that uses the object
  and cannot see the target package (it says when adding that reference would close a cycle).
  Any problem refuses the move. Refused for Microsoft models on either side and for models the
  workspace does not develop. Types from Microsoft packages are not read, so build both packages
  afterwards. A resource or skill is refused too, because its content files would stay behind.
  Not allowed inside `operations[]`, like rename-object.

- **`d365fo_file(action="modify", operation="add-part")` adds a FactBox, info part or form part
  to a form or a form extension.** Nothing wrote `<Parts>` before, so a part on a form meant
  hand-written XML. Pass `partName` and, when it differs, `menuItemName` (the display menu item
  that opens the part, defaults to `partName`), plus `dataSource`, `dataSourceRelation`,
  `isLinked`, `runMode` and `partLocation` as needed. Place it with `previousSibling` or
  `positionType` Begin/End (default End). On a form extension the part is written as
  `<AxFormExtensionPartReference>` after a part of the base form. The XML is the shape the
  platform serializer writes, defaults left out. On a form, a data source or previous part that
  is not there is refused with the names that are. The same part again writes nothing.

- **Tiles, KPIs, resources, form parts, composite data entities and the workflow kinds are
  indexed and searchable, and `search` finds business events.** The full build did not
  extract `AxTile`, `AxKPI`, `AxResource`, `AxFormPart`, `AxCompositeDataEntityView`,
  `AxWorkflowCategory`, `AxWorkflowTemplate`, `AxWorkflowApproval`, `AxWorkflowTask` or
  `AxWorkflowAutomatedTask`, so no shipped one could be found, and `update_symbol_index`
  stored a written one under a type made from its folder name (`workflowtemplate`) with no
  label. Each is now one row with its label and a short signature (a tile's menu item, a
  KPI's measurement, a form part's form, a composite entity's entities, a workflow type's
  category and document), and its XML is kept like other objects'. Search them with
  `types=["tile"]` etc. (`workflow-type` is the AxWorkflowTemplate). `types=["business-event"]`
  lists the classes deriving from `BusinessEventsBase` at any depth. Re-extract the metadata
  and rebuild the index to pick up the shipped objects.

- **`get_object_info` reads workflow objects, tiles, KPIs, service groups, business events and
  query, view and menu-item extensions.** New `objectType` values `workflow` (a workflow category,
  type, approval, task or automated task, found by name), `tile`, `kpi`, `service-group`,
  `business-event`, `query-extension`, `view-extension` and `menu-item-extension`. Until now
  these needed `{"include":"xml"}` or a shell read of the file. The answer lists the object's
  properties and child lists with label texts resolved, and for an extension only what it adds
  or changes. `business-event` reads the class's `[BusinessEvents]` attribute (contract, name,
  description, module) and the contract's `[DataMember]` payload. The XML comes from the index
  or, when the index has no row, the package folders, so no re-index is needed.

- **Opt-in: re-index a changed custom-model file when it is read, or as soon as it is
  written.** A file changed while the server runs (edited in Visual Studio, pulled with git,
  written by a script) stayed stale in the index until the next start or an
  `update_symbol_index` call, so `get_object_info` answered from the old rows. Two new
  settings, both off by default:
  - `REINDEX_ON_READ=true` (`index.reindexOnRead`): before `get_object_info` reads an object
    of a custom model, its file's mtime is compared with the one recorded when it was
    indexed, and a changed file is re-indexed first. The reply says so. Costs one index
    lookup and one file stat per read.
  - `WATCH_CUSTOM_MODELS=true` (`index.watchCustomModels`): the folders of the workspace's
    custom models are watched, and a changed file is re-indexed two seconds after it is
    written, so `search` and `find_references` see it too. A burst of more than 300 files
    (a branch switch) is left to `update_symbol_index(model)`, and the log says so.

- **`get_workspace_info(deepLink=...)` returns the URL that opens a menu item or runs a class
  on the development environment.** Pass a menu item name, `"action:<Name>"`,
  `"output:<Name>"` or `"class:<Name>"` (SysClassRunner), optionally ending in `"@<company>"`.
  A bare name is looked up in the index to pick the display, action or output form, and a
  name that only a class has gets the class runner. The environment root is the UDE's
  `CloudInstanceURL` from the XPP config, or on a VM `Infrastructure.HostUrl` from the AOS
  web.config, and the company defaults to the XPP config's `DefaultCompany`. The URL is built
  only: the environment is not called and no browser is opened. Before, agents wrote `?mi=`
  by hand and dropped the `action:` prefix or the `cls=` of the class runner.

- **`get_workspace_info(changes=true)` opens with the change set in AOT terms, and `base`
  compares a branch with where it left another ref.** Per model, a table of the changed
  objects (added, modified, deleted, renamed) and, for each modified one, the named elements
  that differ: `+field Amount, -index RentIdx, ~method validateWrite, properties`. Both sides
  are read whole (the base from git, the head from the working tree, untracked files
  included), so an element moved inside the file or a reformatted file is not reported as a
  change. Without `base` the uncommitted `git diff HEAD` and its rollback hints still follow
  the summary. With `base="origin/main"` the comparison is the merge base of that ref and
  HEAD, and the raw diff is left out because on a branch it is too long to read. Label files
  and projects are counted, not diffed.

- **`labels(action="list")` audits the label files of a model with `params.audit=true`.** Pass
  `model` (and `labelFileId` to audit one file). Per label file, read from disk in every
  language: translations missing per language, texts left equal to en-US in another language,
  empty en-US texts, one en-US text under several ids, and labels no file of the custom models
  refers to; across the custom models, references to a label id the file does not define.
  `maxResults` caps the ids shown per finding (default 10), `references=false` skips the two
  reference checks. Read-only. Before, an audit meant one `list` call per file and language.

- **Labels can be exported for translation and imported back, as XLIFF or CSV.**
  `labels(action="list", model, labelFileId, params={export:"xliff", targetLanguage:"de",
  outputPath})` writes an XLIFF 1.2 file (source en-US, one target language, comments as
  notes, untranslated units marked `needs-translation`). `export:"csv"` writes labelId,
  comment and one column per language. `idPrefix` and `missingLanguage` narrow the labels.
  `labels(action="update", model, labelFileId, params={importFile})` reads the translated file
  back: only labels the file already has change, an empty text never clears one, a text with
  a line break is skipped (a label is one line), and each language is written through the
  normal label update. `dryRun=true` lists the changes and
  writes nothing. Before, the round trip meant one `update` call per label. A server with
  `MCP_SERVER_MODE=read-only` refuses `outputPath` and returns the export inline.

- **`labels(action="create", params={externalize})` moves an object's hard-coded strings
  into labels, as a dry run unless asked to write.** `externalize` is the absolute path of an
  AOT XML file of a custom model, or the object name with `objectType`. It finds label
  properties holding raw text (`Label`, `HelpText`, `Caption`, `Text`, `Description`,
  `DeveloperDocumentation`, `ToolTip`) and double-quoted texts passed to `info`, `warning`,
  `error` and `checkFailed` (not SSRS expressions such as `=Labels!@SYS7399`, fragments
  padded for concatenation, or commented-out calls), and lists per text the label it would
  reuse (same text in the model) or create. Nothing is written until `dryRun=false`. Then each text goes through the
  same reuse-or-create path `d365fo_file` uses for raw label text, and the file gets the
  references, everything else unchanged. Standard models are refused, and so are files outside
  the package folders and objects of models the workspace does not develop. The BP001 advice of
  `validate_code` names it.

- **`run_systest_class(changedSince="<ref>")` picks and runs the test classes of a change
  set.** A test class is picked when it changed since the ref, or when its code (declaration
  and methods, comments and strings left out) names an object that changed: the table it
  fills, the class it calls, the base test class it extends. An extension counts as the
  object it extends, so a change to `CustTable.ContosoExt` picks the tests that use
  `CustTable`. Candidates are the AxClass files of the git work tree, nothing else is read.
  The answer opens with the picked classes and why, then runs them as one `className` list.
  `listOnly=true` lists them and runs nothing. Classes of several models are listed with one
  call per model and not run, since one run covers one model. Only direct mentions count: a
  test of a class that uses a changed table is not found through that class. `className` is
  no longer required, and a call with neither now says so instead of running `/test:`.

- **`run_bp_check` prints a `fix:` line under the findings of the 24 monikers it reports most
  often.** The finding said what the rule checks but not what to do, so an agent looked the
  moniker up before it could act. The line names the tool call where there is one (for
  example `labels(action="create")` for BPErrorUnknownLabel, `modify-property` with the right
  `objectType` for the eight OperationalDomain and SubscriberAccessLevel pipeline rules). It
  appears once per moniker, on its first finding. Monikers without an entry print as before.

- **`analyze_code(mode="impact")` says what a change set does beyond its own files.** For
  every object changed since `changedSince` (a git ref, default HEAD): the DB sync level read
  from the element diff (none for a code-only change, additive for a new table, field, index
  or enum value and for a removal that loses no stored data, destructive only for a removed
  table field or a dropped or renamed table), the other
  object files of the repository that name it, and for an added or changed menu item,
  service operation or public data entity whether a privilege, duty and role grant it.
  A removed field, method or enum value that another file still names together with its
  owner is listed as a break. The overall sync level and the entry points no role grants
  close the answer. Read from the git work tree and the index only. "Used by" is a
  whole-identifier match in the repository's own files, so it covers custom code only.

- **`validate_code` checks stored objects: `objects: [...]` instead of `code`.** An entry is an
  AOT name (read from its file through the symbol index, or from the copy the index stored),
  the path of an AOT file (`<Model>/Ax<Kind>/<Name>.xml`, absolute or relative to the
  workspace; other files are not read) or `"git:<ref>"`, which checks every
  AOT file that differs from the ref, the same diff `run_bp_check` and
  `verify_d365fo_project` use. Each object is checked with the codeType its root element
  implies (table, form and report XML get their own rules, a class is checked as X++ from its
  declaration and method bodies). The answer has one section per object and one line per
  clean object. One call checks at most 50 objects and says how many it left out. Before, a
  stored object had to be read and pasted into `code` first. `code` is no longer required in
  the schema, the handler still asks for one of the two.

- **`analyze_code(mode="integration", modelName=...)` inventories what a model exposes and
  checks that it can work.** Read from the model's files on disk: its data entities with OData
  (`/data/<PublicCollectionName>`), DMF (the staging table), the entity key and the category,
  its custom services with their operations and service groups, and its business event
  classes. Per entity it names what fails: a public entity without `PublicEntityName` or
  `PublicCollectionName`, two public entities of the model with one OData name, a
  DMF-enabled entity without a staging table, a staging table without the `DefinitionGroup`
  and `ExecutionId` fields DMF writes, a key field that is not a field of the entity. A
  `PrimaryKey` that names no key, a service in no service group of the model and a business
  event without its `[BusinessEvents(...)]` attribute are warned about, and so is an entity
  without a key. System fields (`DataAreaId`, `RecId`, ...) count as entity fields. Over the
  shipped Foundation model (3,266 entities) it reports no error, and warnings only where a
  file really has no key or its `PrimaryKey` names none.

- **`get_object_info(objectType="model")` reads which module references a custom model really
  uses.** Until now the model answer listed the descriptor's references and said that nothing
  read the source. It now scans the model's object files for the types they name (EDTs, table
  fields, extension subjects, types in X++ code), looks each one up in the symbol index and
  reports three lists: missing references (a type from a package the descriptor does not
  reference, with an example object), unused references (no type from that package is named,
  and every package the code uses stays reachable without them, so the list can go as a
  whole) and the used ones. Names in `identifierStr(...)` and the member argument of
  `fieldStr`, `methodStr` and the like are not taken for types. References count
  transitively, the way the compiler resolves them. Microsoft models are not scanned.
  Without a symbol index the section says so instead of guessing.

- **`d365fo_file(action="create")` creates form parts.** New `objectType="form-part"` writes an
  AxFormPart, the object that lets a form be shown as a FactBox or preview part of another form
  through a FormPart menu item. Until now there was no writer for it, so agents hand-wrote the
  XML. It takes `properties.form` (required, refused without it) and `caption`, writes the shape
  of the shipped files (Name, Caption, Form, no Tags) and lists any other key as not written.
  Contract: `get_knowledge(kind="op-spec", topic="form-part")`.

- **`d365fo_file(action="create")` creates cues and cue groups.** New `objectType="cue"` writes
  an AxPartCue (a count, or with `showSum` a sum, of the records a menu item opens, shown on a
  role center or workspace) and `objectType="cue-group"` an AxPartCueGroup (the cues shown
  together). Until now there was no writer for either, so agents hand-wrote the XML. Both write
  the shape of the shipped files in metamodel order, with no Tags. A cue needs `menuItemName`,
  gets `CueMax` 50 when none is given (what the designer writes), and `showSum=Yes` is refused
  without `table` and `dataField`. A cue group takes `cues` as names or `{cue, name?}` and spreads
  their `ElementPosition` the way the designer does. Unknown enum values are refused, a missing
  label is flagged, and any other key is listed as not written. Contracts:
  `get_knowledge(kind="op-spec", topic="cue")` and `topic="cue-group"`.

- **`d365fo_file(action="create")` creates resources together with their file.** New
  `objectType="resource"` writes an AxResource descriptor and its content file in
  `AxResource\ResourceContent\<type>\<fileName>` beside it, where every shipped resource keeps its
  file and the build looks for it. Until now there was no writer for either, so agents hand-wrote
  the descriptor and had no tool to put the file in place. Pass exactly one of `file` (an absolute
  path to copy in) or `content` (its text, with `fileName`). `typeOfResource` defaults from the
  extension (png → Images, js → Scripts, css → Styles, htm → Html, xml → XmlDoc, txt → Text, pbix →
  PowerBIReport, anything else Data). The content is written first, so a refusal (missing source,
  existing content without `overwrite=true`) leaves nothing behind. `action="delete"` on a resource
  now removes its content file too, and so does `undo_last_modification` of the create (only a
  content file the create wrote, not one it replaced). Contract:
  `get_knowledge(kind="op-spec", topic="resource")`.

- **`d365fo_file(action="create")` creates view extensions.** New `objectType="view-extension"`,
  named `"<BaseView>.<Suffix>"`, written into `AxViewExtension` ("View Extensions" in the
  project). Until now the server indexed and read view extensions but could not write one, so
  a field on a standard view meant hand-written XML. The document has the layout of the 17
  shipped view extensions (Name, then eight collections). `properties.fields` adds bound fields
  on data sources of the base view: `{name, dataSource, dataField?, label?, aggregation?}`, with
  aggregation one of Sum, Avg, Count, Max or Min. create does not read the base view, so a data
  source it lacks fails at build.

- **`d365fo_file(action="create")` creates workflow tasks and automated tasks.** New
  `objectType="workflow-task"` (`AxWorkflowTask`) and `"workflow-automated-task"`
  (`AxWorkflowAutomatedTask`), next to the category, type and approval. A workflow type could
  already reference a task in `supportedElements`, but the task itself had to be hand-written.
  Shapes follow the 50 tasks and 29 automated tasks shipped in PackagesLocalDirectory. A task
  takes `document` and `outcomes[{name, actionMenuItem, type?, eventHandler?}]`, with at least
  one Complete outcome (every shipped task has one), and `type` one of Complete, Return or
  RequestChange. An automated task takes `document` and `executionEventHandler`. Missing ones
  are refused and nothing is written. Parameters are in `get_knowledge(kind="op-spec")`.

- **`d365fo_file(action="create")` creates composite data entities.** New
  `objectType="composite-data-entity"` (`AxCompositeDataEntityView`, "Composite Data Entities"
  in the project): one root entity and the entities embedded under it, the shape a header and
  lines import or export uses in data management. Until now that was hand-written XML.
  `properties.rootDataEntity` (required) and `embedded[{dataEntity, relation, name?,
  embedded?}]`, plus label, configuration key, developer documentation, form, entity category
  and read-only. The shape follows the 66 shipped composite entities. Entity and relation names
  are written as given and checked at build.

- **`d365fo_file(action="create")` creates aggregate dimensions and aggregate data entities.**
  New `objectType="aggregate-dimension"` (`AxAggregateDimension`) and
  `objectType="aggregate-data-entity"` (`AxAggregateDataEntity`), the two objects an analytical
  model needs next to `aggregate-measurement`. Until now they were hand-written XML. A dimension
  takes `table` and `attributes[{name, fields?, nameField?, label?, orderBy?, usage?}]`, with
  exactly one Key attribute (the first one when none is marked). An aggregate data entity takes
  `measurement`, `fields[{name, measure | attribute, edt, measureGroup?, dimension?, label?}]`,
  `keyFields` (required when `isPublic`), public names, category and configuration key, and is
  read-only by default. A field without `edt` is refused, because the compiler rejects it. The shape follows the 269 shipped dimensions and 24 shipped aggregate
  data entities. Names are written as given and checked at build.

- **`d365fo_file(action="create", objectType="skill")` writes built-in business skills (AxSkill).**
  One call writes the element `AxSkill\<Name>.xml` and its `AxSkill\<Name>\SKILL.md` (CRLF, no
  BOM), plus optional resources beside it. `properties`: `instructions` (the whole SKILL.md) or
  `instructionsFile` (an absolute path to it), `featureClass?` (an `IFeature` class, such as a
  `Flight`), `resources?[{relativePath, content}]`. `Instructions` is set to the path from the
  packages root for you. The element shape (Metadata.V1 root, Name, Instructions, Resources,
  FeatureClass in that order) matches the shipped skills and round-trips through the bridge
  unchanged. A SKILL.md the platform's skill sync would refuse is refused before anything is
  written: no front matter, a name that is not lowercase letters, digits and hyphens (64 at most),
  no description or one over 1,000 characters, a version that is not MAJOR.MINOR.PATCH. Undo and
  `action="delete"` remove the skill's folder with the element. Visual Studio files it under
  "Skills".

- **`d365fo_file(action="create")` auto-fixes form control element order before writing.**
  AOT metadata XML is order-sensitive: the deserializer silently drops an element that
  arrives out of sequence, with no error. `d365fo_file` now reorders out-of-sequence
  child elements in every `AxFormControl` / `FormControl` to the canonical order mined
  from 309,668 shipped controls, eliminating the correction round-trips that previously
  required 7+ iterations to build a form from scratch. CRLF line endings and blank lines
  between siblings are both preserved. Pass `autoCorrect=false` to skip the fix and get
  strict validation instead.

- **Three `get_knowledge` entries for form authoring:** `form-element-order` (canonical
  element order per control type, ButtonGroup/DataSource placement), `form-parent-child`
  (JoinSource directly on the child datasource, as 9,090 shipped datasources have it;
  LinkType left out for the default Delayed), and `simplelistdetails-authoring` (SidePanel/DetailsHeader
  structure, strip ActionPane wiring, known sub-pattern pitfalls).

- **`build_d365fo_project`, `run_bp_check` and `find_references` publish an `outputSchema` and
  return `structuredContent`.** A client or script had to scrape the verdict, the counts and
  the findings out of the text. Every result of the three tools now carries `ok` and
  `summary`. A finished build adds `status`, `model`, `errors`, `warnings` (new ones, when the
  model has a warning baseline) and `diagnostics`. A BP check adds `model`, `checked`,
  `notChecked`, `newFindings`/`knownFindings` (with a baseline) and `findings` (moniker, path,
  severity, message). find_references adds `target`, `total`, `totalIsLowerBound`, `source`
  (`xref` or `index-scan`), `references`, and `searched: false` where the answer is not a count
  of zero. Lists carry at most 100 items, the text says how many there are. The text answer is
  unchanged. No `outputSchema` is published (MCP does not require one), so the tool list
  does not grow.

- **The index holds menus, so `search` finds them and labels used only in a menu no longer
  look unused.** The extraction never read the `AxMenu` folders: `search` could not find a
  shipped menu, and `find_references` and the unused-label audit (`labels` with
  `audit=true`) missed the labels in it. `search` now takes `menu` in `types`, and a server
  without the metadata files can read a menu with `get_object_info(menu)`. Extract the
  metadata again and rebuild the whole index (`EXTRACT_MODE=all`) to get them. The result
  line of a menu also says how many submenus and items (tiles, separators and references to
  other menus included) it has.

- **`get_object_info(workflow)` lists the providers a workflow type can use, and reads the
  providers themselves.** Which participant, hierarchy, queue and due date providers a
  workflow type can use is stored on the provider only, so the answer for a workflow type
  did not mention them. It now lists them per kind, by the rule the platform uses: a
  provider with `AvailableForAllWorkflowTemplates` No must name the type, one for all types
  must have the `AssociationType` Global or that of the workflow type. A provider for all
  types that does not fit is listed as not offered, with the reason. Reading a provider by
  name says which types it is for, also when its file leaves the defaults out
  (`AvailableForAllWorkflowTemplates` Yes, `AssociationType` Company). The index holds the four kinds too: `search` takes
  `workflow-participant-provider`, `workflow-hierarchy-provider`, `workflow-queue-provider`
  and `workflow-due-date-provider` in `types`, and labels used only in a provider no longer
  look unused in `find_references` and the `labels` audit. For the index part, extract the
  metadata again and rebuild the whole index (`EXTRACT_MODE=all`); `get_object_info` works
  without it where the server has the metadata files.

- **`d365fo_file(action="modify")` can take an element out of a menu or menu extension.** The
  new operation `remove-menu-element` (`menuElementName`, optional `parentMenuElement`)
  removes a menu item, tile, menu reference, separator or empty submenu. Before, only
  adding was possible, so removing one entry meant overwriting the whole file. It writes
  nothing when a submenu still holds elements, also ones that another extension places
  there, or when the element belongs to the base menu or another extension; the reply says
  which file has it.

- **`find_references` takes `targetType="menu"`.** It lists the X++ code that names the menu
  (from the cross-reference database) and the menus and menu extensions that include it
  (from their files). Before, no call answered which menus include a menu. For a menu item
  the reply no longer says that the cross-reference database leaves out menus: the count
  can include them.

### Changed

- **The best practice, compiler and knowledge data is from version 10.0.50.** The BP catalog has
  six new monikers, among them `BPEmptyStatement`, `BPPrivateMethodNotUsed` and
  `BPErrorAggregateFieldInUpdateRecordsetSetting`. The `client`/`server` advice now says that
  10.0.50 rejects the modifier, the set-based advice covers aggregates and `group by` in an
  `update_recordset`, and the `Struct` advice says that before 10.0.48 `remove()` left the value
  in place.

- **`validate_code` is up to 20 times faster on very large classes.** A class of about 1 MB took
  9 seconds and blocked the server for that time; it now takes about half a second. Several
  rules counted line numbers, or searched the text before a match, from the start of the class
  for every match.

- **Every list in a reply now says how many entries exist, how many it shows, what stopped it
  and how to get the rest, and the text and the JSON show the same ones.** Before, the text was
  cut at a character limit that ignored the JSON, the JSON stopped at 100 entries without a
  word, and the advice could name parameters the tool does not have. Now a tool picks its
  entries once, by `limit` and by size: about 12,000 characters for text, 16,000 when the reply
  also has JSON. A cut reads "Listed 53 of 56,403 (limit 1000, stopped by reply size)." In the
  JSON of `find_references`, `run_bp_check` and `build_d365fo_project` the same facts are
  `total`, `listed`, `limit` and `limitedBy` (`limit`, `size` or `source`), with the advice in
  `notes`. (#1569)
  - `search` lists as many rows as `limit` asks for; it used to stop at 10 per type and advise
    a higher limit that changed nothing. `queries[]` answers every query: ten table names used
    to end after the third or fourth. `limit` is now a real maximum, so rows from custom models
    are part of it, at most half of it while other rows are waiting.
  - `find_references` without a cross-reference database says "at least N" when its search of
    the index stopped early; it used to give that number as the total.
  - `run_bp_check` and `build_d365fo_project` list errors first. When not all findings fit, the
    raw xppbp output is left out before any finding, and the reply names the file that has all.
  - `extension_info`, `security_info`, `analyze_code`, `verify_d365fo_project` and
    `validate_code` drop whole rows instead of cutting mid-list, and keep the summary at the
    end. `extension_info(mode="points")` names every method, not only the first 20.
  - `get_object_info` with `objects[]`, and `validate_code` with `objects`, stay under 40,000
    characters: the longest objects are shortened first and none is dropped.

- **`security_info` says that it covers security objects in code only.** Administrators can
  change roles, duties and privileges in the client (Security configuration page). These
  changes are stored in the database and were never included, but the reply did not say so. The
  tool description and the summary of `mode="coverage"` do now.

- **`search` finds fragments inside X++ names faster.** When the full-text search
  finds nothing, the server now checks a short list of candidates from a trigram
  index. Broad fragments and searches during the upgrade can still use the previous
  scan. The extra index builds automatically on first open, in the background for
  large databases. When several servers share one database, the first one builds it
  and the others skip it. It uses additional disk space. Repeated searches reuse a
  bounded set of results until the index changes. Model settings and file checks stay
  live. No manual reindex needed. If the index is ever damaged,
  `npm run db-maintenance -- repair-fts` drops it and the next start builds it again.

- **Looking up labels in a large label file is faster.** `labels(action="info")`
  reuses the list of file paths until the labels database changes. Each lookup
  still checks the files on disk. A lookup by ID and model now seeks by ID even
  when SQLite has no statistics yet. No reindex needed.

- **`find_references` can stop after enough matching methods are found.** Without
  a cross-reference database, the server now reads matching row IDs directly from
  the full-text indexes. A method matching both the preview and full source counts
  once. When a limit cuts off results, the subset can change because matches now
  arrive in row ID order. No reindex needed.

- **`get_object_info` with `include: "xml"` answers a large class with an outline.** A class
  file over 10,000 characters came back whole (up to 40,000 characters), mostly to use a few
  of its methods. It now returns the declaration and, for each of its own methods, the
  signature, line range and size. Read the methods with `{"method": …, "include": "source"}`,
  or the exact XML with `startLine`/`endLine`; add `"full": true` to get the whole file as
  before. Smaller classes, classes with one or two methods and all other object types are
  returned as before.

- **`extension_info(mode="coc")` lists custom models first, with every class named in one
  compact line before the details, and an untyped `search` ranks objects above fields and
  methods.** `extension_info` is capped at 6,000 characters, and its lists came sorted
  alphabetically (index) or by element path (cross-reference database), so on a busy base
  object the custom extensions, usually the reason for the question, were the part the cap
  cut off. Both paths now open with `All N (custom models first): Name [model], …` (up to
  about 2,500 characters, then "… K more") and list custom models first within each
  element group. `search` without a `type` let a table's or class's fields and methods fill
  the window ahead of objects. It now orders exact-name objects, exact-name members, other
  objects, then other members, keeping custom models first inside each band.

- **`add-part` checks the menu item that opens the part.** It wrote any `menuItemName` (or
  the `partName` it defaults to) without looking, so a misspelled name or an action menu
  item produced a part that fails only when the form opens. Now, as the security writers do
  for duties and privileges: a display menu item found in the symbol index is written
  silently, a name that exists only as an action or output menu item is refused (a part
  opens through a display menu item), and a name the index does not have is written with a
  warning to check the spelling.

- **`get_object_info(data-entity)` pages its fields like a table, and each field shows its
  mapping.** The bridge reader listed the first 8 entity fields followed by `(+N more)` and
  the first 20 field mappings, with no way to see the rest, so a standard customer entity
  showed a few percent of its fields. `options.fieldsOffset` and `options.fieldFilter` now
  work on data entities with the same 50-field page as tables, every listed field carries
  its `DataSource.Field` mapping, and the footer names the next offset. No reindex needed.

### Fixed

- **`validate_code` and `run_bp_check` find an extension by its name.** A name such as
  `CustTable.ContosoExt` was reported as not in the symbol index, with or without its type,
  although `search` found it. The lookup accepted only objects without a base object.

- **FP011 no longer reports a form property that the platform ignores.** An element out of the
  serializer's order is dropped when the form is read, so a `HeightMode` after `<Pattern>` has no
  effect and the platform accepts the form. The rule read the dropped value and reported an error
  on such a shipped form. `XML010` still reports the wrong order.

- **A write into a model that is split over hundreds of projects is fast again.** Since
  1.28.0 every `d365fo_file` write read all project files of the model again, twice for a
  single modify, to see which of them list the object. With 1,086 projects one such pass
  took 0.6 s. A project file whose size and times have not changed is no longer read, and a
  pass takes 0.07 s. A file that changed within the last two seconds is still read every
  time, so two changes in the same instant are both seen, as 1.28.0 made sure.

- **`run_bp_check` no longer blocks the server on a long result.** For a rule missing from the
  rule catalog, every finding was compared with the whole catalog again: 1,000 findings took
  about 8 seconds, during which nothing else was answered. Now it is a few milliseconds.

- **Six `generate_object` code patterns no longer generate X++ that cannot compile.** Every
  template was built with xppc. `dimension-controller` extended a class that does not exist; it
  now generates a helper that sets, merges and combines dimensions, and says which form control
  to use. `display-menu-controller` broke the signature of `MenuFunction`; it is now a plain
  class with `main()`. `custom-telemetry` used two missing logger classes; it now uses
  `SysApplicationInsightsTelemetryLogger`. `er-custom-function` used attributes that do not
  exist; extending the ER expression language is no longer supported, so it generates a class
  for an ER *Class* data source. `feature-class` failed on an ambiguous `FeatureStateProvider`,
  and `business-event` called its contract with an argument it did not take. `form-handler` no
  longer puts an event handler in an extension class.

- **Knowledge examples and rules that named missing members, or did not compile, are
  corrected.** All were compiled with xppc: `CustTable.Name` (not a field),
  `SalesFormLetter.postInvoice`, `SalesTable.SalesBalance`, the query `CustTableListPage`, the
  configuration key `WHSAdvanced`, `getAttributeRecId`, `getValueRecId`, `mergeValues` and
  `toString` of `DimensionAttributeValueSetStorage`, the XLSX example, and abstract methods
  written with `;`. Wrong statements are corrected too: `forupdate optimisticlock` was called
  the default pattern although the compiler rejects it, `LedgerDimension` was said to point to
  `DimensionAttributeValue` (it is `DimensionAttributeValueCombination`), a record was said to
  be committed in `FormDataSource.write()`, and `telemetry` recommended `SysGlobalTelemetry`,
  obsolete since 12/2023.

- **The advice under a truncated answer no longer names parameters the tool does not have.**
  `validate_code`, `run_bp_check`, `get_workspace_info`, `analyze_code` and
  `verify_d365fo_project` told the caller to page with `methodOffset` or `fieldsOffset`, which
  belong to `get_object_info`. Each answer now says what narrows that tool.

- **A tile, menu, KPI or workflow object is indexed when a comment in its file holds the text
  `<![CDATA[`.** The index build removed code, comments and processing instructions one after
  the other, so such a comment took everything up to the end of the next code block with it,
  the name included, and the object was left out. They are now found in one pass. No re-index
  is needed unless an object is missing. The calls suggested by `generate_object` for a
  report and by a write that could not update the index now give their values as JSON strings,
  so a path has doubled backslashes there.

- **The server no longer deletes a good symbol index because of the word "malformed" in its
  path.** Any error at startup that named such a path, for example that the index is locked,
  was taken for a damaged file, and the server replaced the index with an empty one. Now only
  SQLite's own message about a damaged file does that.

- **`security_info` finds the roles that get a privilege without a duty, and the roles that
  contain other roles.** Both were left out, so a menu item showed too few roles or none.
  Coverage now has `Role (direct): …` and "Roles that contain these roles"; the details of a
  privilege have "Directly in Roles". `verify_d365fo_project` accepts such a role too. Needs a
  full extraction (`EXTRACT_MODE=all`) and index build; until then only roles re-indexed since
  are included.

- **The totals of `security_info(mode="coverage")` count every duty and role.** They counted only
  the names printed above them, at most 5 duties per privilege and 3 roles per duty, so a menu
  item with 40 roles could show a much lower total.

- **`security_info` and `verify_d365fo_project` count the access that duty and role extensions
  give.** Privileges added by a duty extension and duties added by a role extension were left
  out: menu items showed too few roles or none, and a privilege could read "Used in Duties:
  none". Replies now name the extension: `VendInvoiceView (from <duty>.Extension)`. Needs a full
  extraction (`EXTRACT_MODE=all`) and index build; until then only extensions re-indexed since
  are included. Restart all servers that share the index: an older one that re-indexes a duty
  or role removes these rows of an extension in the same model.

- **The menu operations no longer say that a missing submenu fails the build.** The refusals
  of `add-menu-item-to-menu` and `add-submenu` and the menu knowledge topic said so, but a
  build can pass without reporting that the `<Parent>` of an extension element names no
  submenu. The element is then missing from the menu in the client. The operations refuse the
  same calls as before; the texts now say both.

- **`find_references` no longer reports a used label as unused, and lists the uses the
  cross-reference database does not have.** That database has no row for a label in
  `literalStr()`, in an attribute or in a report expression, nor for some properties, such as
  `EntityRelationshipRole` of a table relation. The index now stores every use of a label (new
  table `label_uses`, about 3.5% of the index size). The uses missing from the database get
  their own section and are not in `total`; `structuredContent` has their number as
  `unrecordedUses`. Without the database the answer comes from the index, for standard models
  too. Extract the metadata again and rebuild the whole index (`EXTRACT_MODE=all`) to get it;
  until then the reply says that these uses are missing.

- **`find_references` lists the reports that use a table field, a table method, an enum or
  another report.** The cross-reference database records the table, query or class
  behind a report, but not these uses, so a field that only a report shows looked unused.
  The index now stores them (new table `report_references`). The reply lists the reports in
  their own section, with the data set field and how often the design uses it, also without a cross-reference database.
  `total` does not count them; `structuredContent` has their number as `reports`, or no
  `reports` when it is not known, as for a whole table. Extract the metadata again and
  rebuild the index to get it. Until then the reply says how many reports were not
  searched.

- **A search right after one containing a stray quote no longer loses results.** A query
  such as `a"b` is not valid full-text syntax, and SQLite reported its error again on the
  next search as well, whatever that one asked for. That search then fell back to matching
  names only and missed objects found by description, label or parent. Each search now
  only sees its own error. No reindex needed.

- **The index has the right type for table fields without an EDT or enum.** They were all stored
  as `String`: in one installation 3,396 of 5,580 such fields are another type, such as
  `Int64` or `UtcDateTime`. `generate_object` for a table with `copyFrom` also took that type for
  an EDT name and refused the table; it now copies the base type and names the size a string
  needs. Extract the metadata and build the index again to correct the stored types.

- **A table whose file states a field's EDT or enum twice is in the index with all its parts.**
  The build stopped at that field, so the fields after it, the methods and the indexes were
  missing. The first value is used, as in Microsoft's metadata API. Extract the metadata and
  build the index again to get the table.

- **The index build lists the objects it could not store after the last model.** Before, each
  was only named between the progress lines of the models, where it was easy to miss.

- **`tfvc` no longer picks the TF.exe of SQL Server Management Studio when Visual Studio is
  installed.** SSMS 22 ships its own TF.exe and `vswhere` can list it before Visual Studio, but
  it does not know the workspace: `history` and `workitem` failed with
  `TFVC_COLLECTION_UNKNOWN` and `status` with "Unable to determine the source control
  server.". SSMS is now ignored. With several versions of Visual Studio installed, the server
  uses the first whose TF.exe knows the workspace of the files, trying the newest first.
  `d365fo_file(action="undo")` and `get_workspace_info(changes=true)` do the same. A
  configured `tfvc.tfPath` still wins, and one set only to work around this can be removed.

- **`tfvc` says which TF.exe failed to read the workspace, and why.** It only asked for
  `D365FO_TFVC_COLLECTION`, which does not help `history`, `view` and `diff` with a version:
  they need the folder mappings too. The answer now has the path of the TF.exe, its exit code
  and output, and points to `tfvc.tfPath`. When the mappings cannot be read, these three
  actions answer `TFVC_WORKSPACE_UNKNOWN` (or `TFVC_UNMAPPED` when TF.exe finds no
  workspace for the folder).

- **Every installed Visual Studio version is found, and the newest is tried first.** Without
  `vswhere`, `tfvc` looked only in the folders of Visual Studio 2022 and 2019, so it missed
  Visual Studio 2026, whose folder is named `18`. The lookup now reads the version folders
  instead of a fixed list, so a later version needs no update. The Power Platform Tools and
  project template lookups use the same list. Project auto-detection also looks in
  `Documents\Visual Studio 18\Projects`, no longer only in the folder of Visual Studio 2022,
  and most messages and instructions that apply to any version no longer name Visual Studio
  2022.

- **`d365fo_file(action="create")` with `xmlContent` no longer creates a label nobody
  uses.** It made one from the name of the table or enum, or from `properties.label`, even
  when the XML had a label, and could add that label file to the project. Now a new table or
  enum without a label gets one made from its name, also with `xmlContent`, and it is written
  to the file. An existing object, overwritten or refused, gets no label you didn't ask for.
  `properties.label` is used when the XML of a table or enum has no label.

- **`object_patterns` no longer shows editable form data sources as not editable.** Form
  files normally write `AllowEdit`, `AllowCreate` and `AllowDelete` only when they are No,
  but the index stored a missing value as No, so almost every data source showed ❌ for
  Edit, Create and Delete, also on `CustGroup`. A missing value is now read as Yes. To
  correct the stored forms, extract the metadata again and rebuild the index; one form is
  corrected by `update_symbol_index`.

- **`get_knowledge` no longer describes a range and a `QueryFilter` on an outer join the wrong
  way round.** A range on the child keeps the unmatched parents (it goes into `ON`); a filter
  drops them (`WHERE`). The entry said the opposite, so check queries written from it. It
  now also covers how ranges and filters combine, empty filters and filters on exists joins.

- **`build_d365fo_project` with a very short `waitTimeoutMs` no longer says that a build
  "keeps compiling" while the AOS restart is already running.** When the window ended
  before the first look at the build state, the reply was written without it, and the
  advice that collecting the result does not restart the AOS again was missing. The state
  is now read at least once, however short the window.

- **`build_d365fo_project` says in `structuredContent` how the steps after the compile ended.**
  Claude Code hands the model that part instead of the text, so an agent that asked for
  `dbSync`, `bpCheck` or `xref` could not tell whether they ran. The new field `steps` has
  an entry per step asked for, also for `deploy` and `restartAos`: `"ok"`, or an object
  with `status` (`ok`, `findings`, `failed`, `notRun`, `unconfirmed`) and what to act on.
  `bpCheck` lists the first 20 findings (with a baseline: the new ones, plus the counts
  `newFindings` and `knownFindings`), `dbSync: true` the tables it synced, a failed step
  the reason and, when there is one, its log file. A failed sync or deployment is now also
  in the first line of the reply, which said "✅ Build succeeded".

- **`build_d365fo_project` gives the number of known compiler warnings in
  `structuredContent`.** On a green build `warnings` counts only those that no earlier green
  build had. The known ones were counted only in the text, so an agent that reads
  `structuredContent` took `"warnings": 0` for a model without warnings. The new field
  `knownWarnings` has their number.

- **`find_references` no longer has its reply cut short under a count of rows it never
  sent.** The tool had no reply cap of its own, so the general 5,000-character cap applied,
  and on a busy table even the default `limit` of 50 was longer than that: on `CustTable`
  the reply stopped after about 34 rows while the Total line still said "(showing 50)",
  and the cut notice advised `methodOffset`, `fieldsOffset`, `compact` and `objects[]`,
  which `find_references` does not take. Its cap is now 16,000 characters, and with the
  xref database the reply lists as many of the rows `limit` asks for as fit below it,
  split between code and metadata as before; for a menu item it leaves room for the menu
  placements, so these are not cut either. The Total line, the headings and the footer
  count the rows in the reply, and the footer says the rest did not fit and how to reach
  them (`referencedFrom`, a narrower target; there is no paging). A cut that still happens
  elsewhere names the parameters that ask for less.

- **`find_references` gives the whole answer in `structuredContent`.** Claude Code hands the
  model that part instead of the text, so agents lost the notes and the advice, and got no
  rows for a label. New fields: `notes` (all the text says beyond the other fields),
  `listed`, `bySide` (code and metadata counts), `returnedByType`, `topCallers`,
  `totalAtMost`, and `from` on each xref row. The rows are sized so that
  `structuredContent` fits the 16,000-character cap: the default 50 fit, a large `limit`
  lists fewer than before.

- **`find_references` lists each caller once in `structuredContent`, with all its lines.**
  With the cross-reference database every reference was a row of its own, so a method that
  reads a field on five lines repeated its caller, path and model five times. An entry of
  `references` now has `uses`, the lines by reference type (`{"field-access": [42, 57],
  "call": [88]}`), instead of `line` and `referenceType`; references without a line (metadata)
  keep `referenceType`. `limit`, `total` and `listed` still count references. The rows take
  fewer characters, so a large `limit` lists more of them; the text keeps its form.

- **`find_references` reports the real total for a label with more than 500 references.** It
  gave the 500 rows the lookup returns as the total. With `referencedFrom` it now gives a
  range, because the lookup does not count code and metadata apart for a label.

- **`find_references` refuses a line break inside a name.** It could add a line to the reply
  that reads as a note from the server.

- **With a cross-reference database, `extension_info(mode="events")` lists real handlers,
  not every reference from an extension class.** The xref query accepted any class member
  that referenced the target from a class whose path contained `Handler`, `Events` or
  `Extension` (its `'%_Handler%'` and `'%_Extension%'` also carried an unescaped `_`, which
  LIKE reads as any one character), so `SalesLine` came back with 960 "handlers", mostly
  ordinary references. Forms were not targets at all. The xref rows are now candidates
  only: each one in an indexed class is kept when it carries an event handler attribute for
  the target and dropped otherwise, and a candidate whose class the symbol index does not
  hold is listed apart as unconfirmed. The answer says how many candidates were confirmed
  and dropped. Form targets (`/Forms/<name>`) are queried too, in the bridge and the SQLite
  xref provider. Needs the `event_handlers` table from the attribute indexing change (a
  rebuilt index). On an older index the xref answer is returned as before.

- **`extension_info(mode="events")` finds every kind of static event handler, not only
  `[SubscribesTo]`. Rebuild the index to get it.** Without a cross-reference database the
  tool matched `SubscribesTo(` in the 10-line source snippet, so handlers written with
  `DataEventHandler`, `FormEventHandler`, `FormDataSourceEventHandler`,
  `FormDataFieldEventHandler`, `FormControlEventHandler`, `PreHandlerFor` and
  `PostHandlerFor` were never returned. On an installation with several custom repositories
  8 of 47 handler classes came back, and the answer read as "no handlers". The indexer now
  parses all eight attributes once (any casing, spaces and line breaks allowed, several per
  method) into a new `event_handlers` table with handler class, method, kind, target, form
  member and event. `mode="events"` and `mode="coc"` with `includeEventHandlers` both read
  it, list custom models first, tag each handler with its attribute kind, match `onInserted`
  to `DataEventType::Inserted`, and say "Showing N of M" when a list is cut (100 static,
  50 delegate, 50 in `coc`) instead of stopping silently at 50 or 20. An index built before
  this change still answers from the old `SubscribesTo` search and says a rebuild is needed.
  Extension rows' `event_subscriptions` now hold every attribute kind as well.

- **Re-indexing a file now stores the same as a full index build.** It runs after every create
  and modify, in `update_symbol_index`, at start-up and in the file watcher, and it stored less:
  a class extension disappeared from `search(type="class-extension")`, an edited table kept its
  old relations and indexes, a menu item lost its target, and a map its methods. Deleting an
  object also left its details behind, such as a privilege's entry points. Objects re-indexed by
  an earlier version stay incomplete until they are re-indexed again or the index is rebuilt.

- **References that spell an object's name in another case are found.** X++ ignores case in
  names, the index did not: 2 of 11 extensions of `SalesFormLetter` were missing, forms with a
  menu item got "No menu items found", and the X++ checks rejected methods an extension adds.
  The name columns of 13 index tables now ignore case. An existing index is upgraded once at
  server start (no re-index; about 12 s on a 2.9 GB index), and older versions can still open
  it. If another process keeps the index locked for 30 s, the start fails and says why.

- **Tools can open the files of custom models after a full index build.** A full build stores
  those paths relative to the packages folder. Several tools opened them as they are, could
  not read the file and did not say so. Now `labels(action="list")` with `audit=true` counts
  the labels used in all indexed files of the custom models, and `validate_code` reports a
  wrong value of a custom enum, or of a standard enum that a custom model extends.
  `run_bp_check` says when a model was built before the object changed, a new table field
  gets the EDT its model already uses for that name, and a data entity outside data
  management no longer causes a duplicate label note. Without the C# bridge,
  `find_references`, class reads and method signatures also use the file. The class resource
  returns the source. No re-index needed.

- **Overwriting an existing table or menu item with `xmlContent` no longer changes
  properties nobody asked for.** `d365fo_file(action="create", overwrite=true)` applied
  the best-practice defaults of a new object: `OperationalDomain`, a
  `SubscriberAccessLevel` that denies all six rights on a staging table, key field and
  relation properties. Now it writes the XML and the `properties` passed with it, and
  completes only what is new in the table: a relation gets `OnDelete` and its cardinality,
  and a field that is in no field group joins `AutoReport`. New objects still get all
  defaults.

- **`security_info(mode="coverage")` says when it does not know the object.** A misspelled
  name, or an object the index does not hold yet, got the same "No menu items found" as an
  object that has none, which reads as "not exposed". The reply now says that the coverage
  is unknown, and how to check the name or index the file. An object asked for under the
  wrong `objectType` is answered as what it is. Before, that worked only when the name was
  typed in its exact case.

- **`security_info(mode="coverage")` points from an extension to its base object.** Menu
  items open the base object, not its extension, so an extension got "No menu items found",
  also when users reach the object from the menu. The reply now says that extensions can't
  have menu items and names the base object to ask for. A class extension can have one that
  opens its own `main` method; its coverage is shown as before. For an extension of a kind
  the mode does not trace, such as an enum, the reply says so.

- **A license code shows its license type.** `get_object_info` and `search` showed the text
  `license-code` instead, for example `Module / license-code`, because the extractor overwrote
  the type it had read from the file. They now show `Access / Number`, or only the group when
  the file states no type. Extract the metadata and rebuild the index to correct existing entries.

- **RPT002 no longer warns on an abstract report data-provider base.** An abstract DP base
  keeps the shared `processReport()` work and leaves the `[SRSReportDataSetAttribute]`
  getters to its concrete subclasses (shipped: `CustVendAdvanceInvoiceDP`), so the warning
  that no getter exists was wrong there. RPT001 already exempted abstract bases. Concrete
  DPs without a getter are still reported.

- **The server knows all enums that the platform itself defines, such as `SelectionField` or
  `FormViewOption`.** It knew only 20, so `validate_code` reported correct code as an error,
  `get_object_info` answered "not found", and a new field could get a new enum of the same name.
  They now come from the installed platform (`bin` in the packages path), shortly after the server
  starts and after a platform update, or with the next full build when
  `REINDEX_CHANGED_ON_STARTUP=false`. Azure gets them with the next platform pipeline run, if the
  packages zip contains `bin`. A wrong value such as `NoYes::Maybe` is now an error; until the
  enums are read, a built-in list answers and it is only a warning.

- **COC004 no longer reports `if (next validateWrite())` as SYS10028.** When `next` is the
  `if` condition itself (also `!next`, or `next` as the first operand of `&&`/`||`), the
  call runs on every path and the compiler accepts it, but the rule saw an `if` on the line
  and reported an error. Shipped code uses this shape. `next` after a short-circuit
  operand, in an `else if` condition or inside an `if` block is still reported.

- **`add-relation` on `d365fo_file` no longer drops `constraints` when callers use the
  spelling the C# bridge error message suggests.** The bridge error says "pass 'constraints'
  as [{field, relatedField}]"; callers who followed that hint sent `constraints` with
  `{field, relatedField}` elements, but the parameter normalizer's auto-correction was
  blocked (Zod stripped unknown keys first), so the bridge always received null and threw
  the same error on retry. Fixed by: (1) adding `constraints` as an alias for
  `relationConstraints` so it is renamed before schema parsing; (2) expanding the
  `relationConstraints` element schema to also accept `{field, relatedField}` keys — both
  `{fieldName, relatedFieldName}` (documented) and `{field, relatedField}` (bridge error
  spelling) are now valid, with a schema-level guard requiring at least one complete pair
  (the writer already resolved both spellings). No caller changes needed.

- **`get_object_info` on a data entity lists its data sources, nested joins included.**
  The bridge asked `AxDataEntityView` for `DataSources`, a property it does not have (an
  entity keeps them on `ViewMetadata`, like a view). Every entity read threw, the
  "Data Sources" line was always empty and the bridge log warned
  `'AxDataEntityView' does not contain a definition for 'DataSources'`. Entities and views
  now share one reader that walks the query tree depth first and records each joined data
  source's parent and join mode, so `CustCustomerV3Entity` shows its 19 data sources instead
  of none. Restart the server to load the new bridge. No reindex needed.

- **`labels(action="search")` reads an uppercase NOT, OR, AND or NEAR as a word, and keeps
  punctuated queries on the index.** Only hyphenated words were quoted for FTS5, so the rest of
  the query was FTS5 syntax: `Do NOT post` returned the labels with "do" that do not contain
  "post", and `Discount OR surcharge` every label with either word. `posting profile?` and
  `Note: posting` raised an FTS5 syntax error and fell to the slower LIKE scan. Every word is
  now quoted, so it is matched as text.

- **`d365fo_file(action="undo")` undoes a created file after it was staged with `git add`.** Undo
  counted any file in the git index as tracked and ran `git checkout HEAD -- <path>`, which fails
  for a file HEAD does not have ("did not match any file(s) known to git"). Undo now asks whether
  the file is in HEAD (`git cat-file -e HEAD:<path>`). A staged file that is not in HEAD is
  handled like an untracked one: it is deleted only when this session created it, and its index
  entry is removed with `git rm --cached`.

- **`search` finds a word with letters outside ASCII.** The query cleaner kept only what `\w`
  matches, which is ASCII, so `Přístup` became the words `P` and `stup`: the first was dropped
  and the second searched as a prefix, which found words starting with "stup" and never the
  description that holds "Přístup". The Czech stop words (`ukaž`, `třídy`) never matched for
  the same reason. Letters of every script are now kept. No re-index needed.

- **`update_symbol_index` takes the AOT folder from the file's own folder.** It took the first
  folder in the whole path whose name starts with `Ax`, so a folder above the model named like
  one (`C:\Users\axel\…`, `D:\AxDev\…`, or a model called `AxContosoTools`) won: the file was
  indexed with a type made from that folder's name (`dev`) and the folder above it as its
  model, and a model descriptor under such a folder was indexed as an object. The AOT folder is
  now the file's parent (`AxLabelFile` for a label text file), and model re-index lists only
  the XML files directly in an AOT folder. Run `update_symbol_index` on a file indexed under
  the wrong model to correct it.

- **Undo of a created object no longer removes a project entry the create did not add.** The
  created-artifact ledger recorded the configured project for every create, so undo took the
  object's `<Content Include>` out of a project that already listed it before the create. On the
  bridge paths a create that registered in a project found in the solution recorded no project,
  so undo left that entry behind. All three create paths now record the project only when
  `addToProject` reported that it added the entry, and record the project it really used.

- **Undoing two new objects of one type no longer leaves an empty project folder entry.** When a
  create added a `<Folder Include>` (for example `Data Entities\`) and a second create put
  another object in it, the undo of the first object read and dropped the "this session added
  the folder" record even though the folder was still in use. The undo of the second object
  then kept the empty folder entry. The record is now read only once no object uses the folder.

- **`run_bp_check` with `showKnown=true` lists the known findings in the structured result
  too.** Only the text listed them: `structuredContent` gave their number in `knownFindings`
  and left them out of `findings`. A client that shows the agent only `structuredContent`
  (Claude Code does) therefore showed it `knownFindings: 6, findings: []`. `findings` now has
  the new findings first and then the known ones, each marked `known: true`. The list still
  ends at 100 entries; `newFindings` and `knownFindings` count all of them. Without
  `showKnown` nothing changes.

- **`d365fo_file(action="delete")` no longer reports a failed project removal for a project it
  already cleaned.** When the active project and the model's project list named the same
  `.rnrproj` with another case or separator (`K:\Projects\A.rnrproj` and
  `k:/projects/a.rnrproj`), the membership lookup read it twice and listed it as an owner twice.
  Delete removed the entry from the first and then reported "the entry did not match on
  removal" for the second. Project paths are now compared case-insensitively with `/` and `\`
  treated alike, so each project is read once.

- **Project writes treat `/` and `\` alike in `.rnrproj` Include and Folder entries.** MSBuild
  reads both as a path separator, but every Include comparison used the text as written. A
  project edited by hand or generated outside Visual Studio with `AxClass/Name` or
  `Folder Include="Classes/"` got a second `AxClass\Name` entry and a second `Classes\` folder
  on the next create, delete and undo did not find the entry to remove, and project removal did
  not count it as membership. Includes are now compared with `/` folded to `\`.

- **A model's `.rnrproj` is found in the solution whatever the case of its file name.** The
  solution scan that picks the project to register a new object in (when `projectPath` is not
  set) matched the model name and the `.rnrproj` extension case-sensitively, so
  `contosoext.rnrproj` or `ContosoExt.RNRPROJ` was not found for model `ContosoExt` and the
  create reported that no project exists. The match is now case-insensitive, as Windows file
  names are.

- **`validate_code` no longer checks the wrong object when several share a name.** For a name in
  `objects` only the first index row was read, so a changed table could be reported as "no
  findings" when only its form was checked. An entry can now be `{objectType, objectName}` (the
  type was ignored before). A name that several objects share, for example a form and its menu
  item, is not checked without a type, and the answer lists the types to choose from. The answer
  no longer starts with ✅ when something you asked for was not checked. `run_bp_check` now also
  takes type spellings like `AxTable` and `data_entity`.

- **`validate_code` no longer reports SEL001 for `today()` in a comment or a string.** The rule
  matched the raw text, so a trailing comment that named the old call, as in "ToDate = today()",
  was reported as a deprecated call. It now matches code only, like the other select rules.

- **`validate_code` accepts a class constant or static field used as `Class::Name`.** It looked
  the name up among the methods only and reported valid code as the error "Static method not
  found", which also refused the write with `GROUNDING_ENFORCE=true`. It now reads the class
  declaration, with its parent classes and extensions, from the copy in the index or from the
  file. A misspelled constant is still an error and names the closest one. When no declaration
  can be read, it is a warning that does not refuse the write. No re-index needed.

- **`validate_code` accepts the short names of the report attributes.** RPT001 and RPT002
  looked only for `SRSReportParameterAttribute` and `SRSReportDataSetAttribute`, so a data
  provider that wrote `[SRSReportParameter(...)]` or `[SRSReportDataSet(...)]`, which X++
  allows and shipped code uses, was reported as missing its contract or its dataset getter.
  Both spellings now count, and a name that appears only in a comment no longer does.

- **`validate_code` reports a table without a TableGroup or a Label as a warning, not an
  error.** XML003 and XML002 made the result an error, but such a table compiles and deploys:
  the platform reads a missing TableGroup as Miscellaneous, and shipped tables leave it out.
  Both still show, and the XML003 fix now says that leaving it out means Miscellaneous.

- **`validate_code` COC006 flags a static find only on the extended table.** In a table CoC
  the rule reported any `X::find…(this.RecId)` as a re-read of the record, including a find on
  another table that follows a foreign key to a different record, which `this.orig()` cannot
  replace. It now reports a find only when `X` is the table the class extends.

- **`validate_code` COC004 accepts a wrapper of a `[Replaceable]` method and warns on form
  wrappers.** The compiler does not enforce an unconditional `next` when the wrapped method is
  `[Replaceable]`, and does not hold wrappers on a form or its data sources, controls and data
  fields to SYS10028, yet COC004 reported both as errors, also on shipped code that compiles.
  With the symbol index available it now looks up the wrapped method on the class or table and
  its ancestors and stays silent when it is Replaceable. Without the index it keeps the error and
  says that a Replaceable base method is the exception. A form wrapper gets a warning. The
  note that `d365fo_file` create and modify append after writing X++ asks the index the same
  way, so writing such a wrapper no longer reports an error that "will fail the build".

- **`validate_code` COC001 and COC004 check a CoC wrapper whose method header spans lines.**
  Both needed the whole parameter list on the declaration line, so a wrapper written one
  parameter per line, the usual layout for a long list, was never checked: a default value
  copied into it, or a conditional `next`, went unreported. Both now read the header up to
  the method body. COC004 also reads a dotted (.NET) return type and matches `next` in any
  case, as X++ does.

- **`validate_code` SEL004 reports only a while select nested in another.** The rule warned
  about any method with two `while select` statements and no `join` anywhere, so loops that
  follow one another were reported as N+1 queries, and a real nested loop passed as soon as
  the method had a join elsewhere. It now locates each loop's body by brace depth and reports
  the inner loop, naming the line of the loop around it.

- **`validate_code` SEL005 stays inside the where clause.** The clause ran on until the next
  `;` or `{`, so the aggregates of a later join (`join sum(Amount) from …`), a macro call that
  ends the clause, and SysDa's `.where(...)` builder method were reported as function calls in
  a where clause. The clause now ends at `join`, `order by`, `group by` and an index hint too,
  and macros, aggregates and `.where(` are skipped. The fix text no longer says the call
  prevents index usage: X++ evaluates it before the query is sent and passes the value.

- **`validate_code` judges SEL010 and TTS001 per method when a whole class is pasted.** Both
  took the top-level brace block as the method, which for a class with its methods inside the
  class braces is the whole class. So a buffer declared in one method made SEL010 report a
  select expression on the table name in another, and a transaction opened in one method and
  closed in another passed TTS001 or was reported for the class. Both now split a pasted class
  into its methods, and TTS001 points at the method's declaration line.

- **A created security policy keeps its context type, primary table and query.** The XML
  writer for `security-policy` put `<ContextType>` after `<Label>` and `<RoleName>` before
  `<PrimaryTable>` and `<Query>`. The metadata reader drops an element that comes after one it
  has already passed, without an error, so a role-based policy came back with the default
  context and without its primary table and query, and constrained nothing. Elements are now
  written in the order every shipped policy uses (Name, ConstrainedTable, ContextString,
  ContextType, Enabled, Label, Operation, PrimaryTable, Query, RoleName, ConstrainedTables).
  The same fix puts `<LicenseCode>` before `<ParentKey>` in a created configuration key, and
  `<AllowDuplicates>` before `<AlternateKey>` in a unique index written by the smart table
  builder. Recreate a policy written by an earlier version.

- **`add-delete-action` that changes the type of an existing entry keeps its Table, Relation
  and Tags.** The rewrite built the entry from the call's arguments alone, so an entry with a
  `<Relation>` or `<Tags>` lost them, and its `<Table>` fell back to the entry name when
  `deleteActionTable` was not sent. Values the call does not send now come from the entry. A
  call that changes nothing (same type, or removing an entry that is not there) now reports
  `skipped`, so the reply does not count it as a change. Removing the last entry writes
  `<DeleteActions />` instead of an empty open and close tag.

- **`rename-field` repoints the related side of a self relation.** In a relation whose
  `RelatedTable` is the table itself (a parent/child hierarchy, such as a `ParentId` pointing
  at the same table's `Id`), both `Field` and `RelatedField` name fields of this table. The
  bridge moved only `Field`, so the related side kept the old name and the table no longer
  compiled after a rename that reported success. `RelatedField` of a field constraint and of a
  related-fixed constraint now moves too when the relation points at the same table (for a
  table extension, at its base table). Rebuild the C# bridge to get this fix.

- **Adding a label no longer rewrites the rest of the `.label.txt` file.** `labels(action="create")`
  and `action="update"` read the file into a list of labels and printed the list back, so every
  other line was lost or changed on each write: blank lines, `#` lines, comment lines above the
  first label, a comment of several lines (joined into one) and a comment's own indentation. A
  one-label change showed up as a diff of the whole file. The file's lines are now kept as they
  are, and only the added or changed label's lines are written. A new label lands in the group
  of the label above it, before the blank line or `# Section` line of the next group. A line
  starting with `#` is no longer read as a label.

- **`modify-field` now accepts `fieldLabel=""` and `fieldHelpText=""` to remove the field's
  `<Label>` or `<HelpText>` element.** Previously an empty string was silently ignored (falsy
  check), so the bridge was called with no properties and returned "given no properties, so it
  would change nothing." Passing `""` now routes the removal through the XML writer, which drops
  the element and leaves everything else in the file untouched. The workaround of using
  `replace-code` for this is no longer needed. Applies to `objectType="table"` and
  `objectType="data-entity-extension"`, and to `objectType="table-extension"` for fields
  the extension defines itself (not fields overriding a base-table field via
  `add-field-modification`).

- **`modify-field` now works on a data entity (`objectType="data-entity"`).** It failed with
  `Bridge error [-32602]: Table or table-extension '<Entity>' not found`, because the bridge's
  `ModifyField` only looks up tables and table extensions, so the only way to change a mapped
  field was remove-field + add-field. The server now edits the mapped field in the entity file
  in place, as it already did for a data-entity-extension: `fieldLabel`, `fieldHelpText`,
  `fieldMandatory`, `fieldAllowEdit` and `fieldAllowEditOnCreate`. An empty `fieldLabel` or
  `fieldHelpText` now removes the element (this also applies to data-entity-extensions).
  `fieldType`, `fieldEnumType`, `fieldStringSize`, `fieldIgnoreEdtRelation`, `fieldGroupPrompt`
  and a new `dataField`/`dataSource` binding are refused by name, and the refusal points to
  remove-field + add-field. `computedFieldMethod` is unchanged. No bridge rebuild needed.

- **`add-entry-point` and `add-data-entity-permission` change or refuse a different grant
  instead of reporting "already present".** Both answered "already present, nothing written"
  for any entry with the same name, so asking for `accessLevel="maintain"` on a Read
  permission reported success and left Read, and an entry point for another object under the
  same `entryPointName` was taken for the existing one. Now a different `accessLevel` on the
  same entry replaces its `<Grant>` (the reply names the old and new rights), an entry point of
  that name for another object or type is refused with nothing written, and a call without
  `accessLevel` still leaves an existing entry as it is. Only the entry's own `<Grant>` is
  changed, never one of a form data source or field nested in it, and an entry without a
  `<Grant>` of its own gets one.

- **`find_references` on a class finds every subclass and implementer, whatever case they
  spell it in.** Without the cross-reference bridge, `extends` matched the base name exactly, so
  a subclass declaring `extends RunbaseBatch` was not a reference to `RunBaseBatch` (the standard
  application has 7 such subclasses). `implements` was filtered case-sensitively, which dropped
  a class declaring `sysPackable` after the query had found it, and by substring, which counted
  `ContosoIPricedAudit` as implementing `ContosoIPriced`. Both now match the whole name,
  ignoring case, and look-alikes no longer use up the limit.

- **`find_references` with `ownerName` reads the owner's source, not three unrelated types.**
  Without the cross-reference bridge, the fallback recovers calls below a method's first 10
  lines by reading the source of a type that declares it. It took the first three types
  declaring a method of that name and ignored `ownerName` (or `Owner.method`), so for a common
  name such as `find` it listed calls in unrelated types and never read the owner. With an
  owner it now reads only the owner, matched in any case. The rest of the fallback is still a
  name-based match, and the result still says so.

- **`find_references` refuses an argument it does not take instead of ignoring it.** Unknown
  arguments were dropped silently, so `offset: 50` (the tool has no paging) returned the same
  first rows again as if it had worked, and a misspelt `limt` fell back to the default. The
  call now fails with `isError` before anything is looked up, names every unknown argument
  and lists the tool's parameters. Calls with only known arguments are unchanged.

- **`find_references` takes `limit` as a whole number, 1 or more, and counts the rows it
  lists.** Any number was accepted. A negative `limit` removed the cap: with the xref
  database, `limit: -10` listed 990 references, and on the index fallback SQLite read it as
  "no limit". A fractional one made SQLite fail, which the fallback reported as no X++
  references, and `0` listed nothing (on the fallback: "no references"). Such a call now
  fails with `isError` before anything is looked up, and the message names `limit` and the
  rule instead of dumping the schema error. There is no maximum, as before. The Total line
  said "(showing 1000)", the rows the bridge returned, above a list of 5. It now gives the
  number of rows listed, and the footer says how many of the returned rows are listed and
  how far `limit` can usefully go.

- **`d365fo_file(action="modify")` no longer leaves `.xml.backup-…` files in the packages
  folder.** Outside git, where `undo` cannot revert a modify, the server copies the file
  before each operation. The copy lay next to the metadata file, so TFVC listed every one as
  a pending add and they had to be deleted before a check-in. Copies, also those asked for
  with `createBackup=true`, now go to `backups/<Package>/<Model>/Ax<Type>` beside the index
  database (`index.dbPath`), and the reply still gives the path. The server deletes copies
  there that are older than 30 days. Files that earlier versions left in the packages folder
  are not touched: delete them yourself when you no longer need them.

### Security

- **`axdb_sql` no longer reads bank and card numbers, government and tax IDs, birth dates
  and other private details, HR, pay, health and leave data, email, phone and postal
  addresses, or credentials unless you allow it.** The tool connects to SQL with Windows
  authentication, around D365FO security roles and data security policies, so an agent
  misled by text it had read (prompt injection) could read any table, and what it reads
  goes to the AI provider. The new setting `sql.blockedData` (`D365FO_SQL_BLOCKED_DATA`)
  lists tables (`VENDBANKACCOUNT*`) and columns (`*.*EMAIL`, in every table that has one)
  that a query may not use. The built-in list also covers the content of the database log,
  attachments and emails; names, account numbers and RecIds stay readable. A blocked query
  fails with `AXDB_DATA_BLOCKED`, checked on the tables and columns SQL Server resolves.
  `SELECT *` on a table with a blocked column is refused too (`CUSTTABLE`, `VENDTABLE`,
  `SALESTABLE`, `PURCHTABLE`, `PROJTABLE` and `DIRPARTYTABLE` among them): name the
  columns. To read such data for debugging, take one entry off (`default,-*.*EMAIL`), or
  set `none`; `default,CONTOSO*` adds your own tables. This limits what can leak through
  the tool; it does not detect prompt injection. **If you use `axdb_sql`, rebuild the
  bridge** (`dotnet build bridge/D365MetadataBridge -c Release`) and restart: queries are
  refused with `SQL_BRIDGE_OUTDATED` until then, because an older bridge ignores the list.
  See [AXDB_SQL.md](docs/AXDB_SQL.md#sensitive-tables-and-columns). (#1600)

- **Every place that offers or reports `axdb_sql` now says that what the agent reads is
  sent to your AI provider:** setup, `config sql`, `doctor`, the tool's description,
  contract and `status`, and the docs. Where you turn it on, it also says to mask real,
  unmasked data first or look it up yourself. `status` also says when `sql.blockedData` is
  switched off. The agent is told to say where rows go before its first query. (#1600)

- **`d365fo-mcp config sql` asks whether to keep sensitive data blocked.** Answer no for a
  masked or demo database, and the agent can read every business table again; this writes
  `none` to `sql.blockedData`. A list of your own stays when you answer yes. (#1600)

- **Agents no longer read AxDB through a terminal, a script or a SQL client on their own,
  or suggest it.** That route skips `sql.blockedData`. If you ask for it, the agent first
  says where the rows go and waits for your yes. Until now scripts were only ruled out
  because they hang in Visual Studio, which other clients can ignore. **Copy
  `.github/copilot-instructions.md` (or your `CLAUDE.md` made from it) to your workspace
  again** to get the rule; it is guidance, not a lock. (#1600)

### Dependencies

- **npm dependencies updated with `npm update`, and the `package.json` ranges raised to the
  installed versions.** Runtime: `@modelcontextprotocol/sdk` 1.32.3, `@azure/msal-node` 7.2.5,
  `@azure/storage-blob` 12.34.0, `@clack/prompts` 1.9.0, `commander` 15.1.0, `compression`
  1.8.2, `dotenv` 18.0.10, `express` 5.3.0, `express-rate-limit` 8.7.6, `zod` 4.6.7, plus
  transitive updates. Dev: `typescript` 7.1.2, `@biomejs/biome` 2.6.11 (config schema
  migrated), `@types/node` 26.6.12, `esbuild` 0.28.2, `tsx` 4.23.16. `npm audit`: 0
  vulnerabilities. No code change was needed.

- **C# bridge: `System.Text.Json` 8.0.5 → 11.0.1 (bridge and binary model extractor) and
  `Microsoft.SqlServer.TransactSql.ScriptDom` 161.8901.0 → 180.154.0.** Built with 0 warnings
  and 0 errors; checked against a live devbox (metadata reads, the AxDB SQL policy that refuses a
  batch, a read-only SELECT). The AxDB policy still parses with `TSql160Parser`. Rebuild the
  bridge after updating (`d365fo-mcp update` offers it) to pick the new assemblies up.

## [1.28.0] — 2026-12-17

After updating, rebuild the C# bridge (`d365fo-mcp update` offers it) and the symbol index:
several entries below take effect only then, and each of those says so.

### Added
- **`d365fo_file(action="modify")` adds and removes the operations of an existing service.** New
  `add-service-operation` and `remove-service-operation` on `objectType="service"`. Until now the
  only route was `create(overwrite=true, xmlContent=...)`, i.e. hand-written XML. Both take
  `operationName`; `methodName` defaults to it. Adding a name that is there writes nothing, and is
  refused when the existing operation calls another method.
- **Models in other teams' repositories can be indexed and read without junctions, and are
  never written.** `environment.additionalMetadataPaths` (`D365FO_ADDITIONAL_METADATA_PATHS`,
  separated by `;`) lists further metadata roots, for example a foundation repo and a regional
  repo beside the local one. Extraction and label indexing read every root, their models count
  as custom, and the first root that holds a package wins: writable root, the list, Microsoft
  packages. Create, modify, delete, rename, label writes, scaffolds and undo refuse a file or
  model there, also through a junction, and `packagePath` or `D365FO_ALLOW_CROSS_MODEL_WRITE`
  do not lift that. `doctor` reports a root that is missing, empty, overlapping, or repeats a
  package. On a traditional VM with the list set, `D365FO_CUSTOM_PACKAGES_PATH` is indexed too.
  Without the setting nothing changes.
- **The C# bridge reads the additional metadata roots too, so live lookups cover every
  repository.** It searches the writable root, then `environment.additionalMetadataPaths` in
  order, then Microsoft packages, and refuses to create or change an object in a model of a
  read-only root. It opens those roots read-only, so not even an empty folder is created
  there. Rebuild the bridge after updating: an older one ignores the roots, the server says so
  at startup, and their objects are answered from the index.
- **Builds compile against models in the additional metadata roots.**
  `build_d365fo_project` passes every root of `environment.additionalMetadataPaths` that exists
  to `xppc` as a reference folder. The compiler needs the referenced packages compiled, source is
  not enough, so a failed build names the ones that are source only instead of leaving "class
  does not exist" to be read as a code error. Building a model of a read-only root is refused.
  `get_workspace_info` lists the roots and marks a missing one.
- **`d365fo_file(action="modify", operation="add-data-entity-permission")` adds a second
  data entity to an existing security privilege.** Until now the only route was
  `create(overwrite=true, xmlContent=...)`, i.e. hand-authored XML, because `create` takes a
  single `properties.dataEntity`. The operation (`objectType="security-privilege"`) appends
  one `<AxSecurityDataEntityPermission>` to `<DataEntityPermissions>` in the shipped element
  order (Grant, Name, Fields, Methods; 4,260 shipped permissions measured). Required
  `dataEntityName`; optional `accessLevel` (`view`/`read` = Read only, `maintain` =
  Correct+Create+Delete+Read+Update, default `view`; any other value is refused, not
  degraded to Read). Idempotent on the entity name, case-insensitively. It writes the XML
  directly, like `add-entry-point`: security objects have no bridge write path.
- **`get_object_info` reads `objectType="security-privilege"`.** It answers what
  `security_info(mode="artifact")` does, plus the data entity permissions, which no tool showed
  (a privilege that only grants an entity read as having no entry points), the tags and the file.
  `options={"include":"xml"}` and `objects:[]` work as for every other type, so a privilege can be
  read before it is overwritten.
- **`modify-field` now accepts `fieldAllowEditOnCreate` (boolean).** Previously, only
  `fieldAllowEdit` could be set via `modify-field`; `AllowEditOnCreate` was a separate XML
  property with no MCP parameter, requiring a manual workaround. Passing
  `fieldAllowEditOnCreate=false` writes `<AllowEditOnCreate>No</AllowEditOnCreate>` on the
  field (staging key fields that must not be editable on create); `true` writes `Yes`. Supported
  on tables, table-extensions, data-entities and data-entity-extensions (the two properties are
  independent and can be set in the same call). Written by this server in canonical element order,
  also without the bridge.
- **`get_object_info` reads a model's BP suppression list.** New
  `objectType="ignore-diagnostic-list"` (single and `objects[]` forms) lists the
  `<Diagnostic>` entries of a `{Model}_BPSuppressions.xml`: path, moniker, severity and
  justification. `name` is the list's file name (with or without `.xml`) or the model's
  name, which also picks the model to look in; `options.modelName` and `options.packagePath`
  override that. `options.path` and `options.moniker` keep only entries containing that text
  (case-insensitive). A missing list is reported as "not found" (an error, not "nothing is
  suppressed": it may belong to another model), and the answer does not go through the
  symbol-index guidance other types get. Before this, the only way to see what was already
  suppressed was to read the file by hand.
- **A create or overwrite with `xmlContent` now warns about elements the platform's metadata
  reader skips.** AOT XML is order-sensitive: the reader takes the child elements of each
  element in a fixed order and drops one placed after a later sibling without an error. A
  privilege grant written `Read, Update, Create, Delete` loads with Read and Update only, and a
  table property written after `ReplacementKey` is not there for Visual Studio, the build or
  the runtime, while the file and the build look clean. After a raw-XML write, `d365fo_file`
  now asks the C# bridge (new method `roundTripXml`) to read the file with the metamodel and
  serialize it again, and lists every element that was in the file with a non-default value
  and is missing after the read (`⚠️ Round-trip: ...`). Defaults the serializer leaves out
  (`<IsObsolete>No</IsObsolete>`) are not reported. Advisory only: the file is written as
  given. Without the bridge, or with a bridge binary built before this change, the check is
  skipped silently. Rebuild the bridge to get it.
- **`build_d365fo_project(deploy: true)` refuses before the build when the UDE environment
  runs an older platform than this machine.** The environment accepts a package only when
  its platform version is not newer than its own, so a deploy from a newer local platform
  failed late, after the build and the upload, with "Mismatched to Finance and Operations
  Application Host". Before building, the server now reads the environment's platform
  version (the Package Manager's `msprov_getfinopsapplicationdetails`, which Visual Studio
  also reads) and compares it with the local one (`bin\Microsoft.Dynamics.AX.Metadata.dll`
  under the XPP config's FrameworkDirectory, which the package is stamped with). When the
  environment is older, nothing is built and the reply names both versions and the fix:
  update the environment in the Power Platform admin center, or deploy from a matching
  local platform. A version that cannot be read on either side, an environment that does
  not answer within 15 seconds, or a difference in the revision number only (the fourth
  part), lets the deploy go ahead as before.
- **A failed UDE deploy quotes the environment's own log of it.** The library's status lines
  rarely say why a deploy failed. The reason was in `operationlogs.zip` of the operation in
  the Package Manager's Operation History, which had to be downloaded by hand. After a
  failure the server now finds the deploy operation (`msprov_operationhistory`), saves its
  logs next to the deploy log (`*.deploy.operationlogs.zip`) and quotes up to 20 error lines
  of its sync and deploy logs in the reply. Best-effort: nothing is added when the package
  never reached the environment or the logs cannot be read within a minute.
- **Team rules per object type reach the agent through the server, for every client.**
  Clients load scoped rule files (`.claude/rules`, `*.instructions.md`) only when the agent
  touches a matching file, and an MCP write never does, so a team's table or menu item rules
  were skipped exactly when one was being written. Copilot in Visual Studio has no hook to
  work around that. New setting `workspace.rulesPath` (`D365FO_RULES_PATH`): a folder of
  markdown files, each naming in front matter the `objectType` values it applies to
  (`objectTypes: [table, table-extension]`). `prepare(mode="create"|"change")` puts the
  matching rules in front of its reply (change mode also matches `<type>-extension`), and
  the first successful `d365fo_file` create or modify (or `generate_object` scaffold) of a
  matching type in a server
  session appends them once. At most 4,000 characters per reply, files re-read when they
  change, a missing folder logged once and ignored. No tool or schema change. Unset, nothing
  changes.
- **`verify_d365fo_project` checks that a change set is wired up, in one call.** Pass
  `objects: ["git:<ref>"]` (for example `"git:origin/main"`) and every object of the model
  changed since the ref, committed or not, comes back in one table: the project of the
  model that lists it (in none is an error, in several a warning), for a menu item the
  privilege, duty and role that reach it or where that chain stops, and any `@File:Id` label
  it uses that its model's label file does not have. A line below the table says whether the
  next deploy needs a database sync (a table, view, data entity, EDT or enum changed).
  Before, this took a `security_info` call per menu item, a label lookup per id and a
  project check per object. Security is read from the model's own files and the index, so a
  privilege written a minute ago counts. It is the same `git:<ref>` entry `run_bp_check`
  takes. No new parameter.
- **The `verify_d365fo_project` wiring check (`objects: ["git:<ref>"]`) also checks legacy
  label ids like `@SYS12345`.** Only `@File:Id` references were checked, so a mistyped
  `@SYS` or `@GLS` id in a changed object passed as wired. Legacy ids (the 27 AX-era label
  files of the standard packages, `@` and 2 to 4 letters and digits, in metadata and in X++
  source) are now looked up in the label index. An id its file does not have is reported as
  missing (an error), and an id of a file the index does not hold at all (labels not
  indexed, or that package left out) as "not in the label index" (a warning). A sweep of
  63,000 distinct legacy ids in the ApplicationSuite Foundation tables, classes, forms, EDTs
  and display menu items found 9 not in any label file, all real dangling references in
  the shipped code (8 `HelpText` values and one XML doc comment).
- **`labels(action="delete-file")` deletes a whole label file in one call.** Removing every
  label left the `AxLabelFile` descriptors and empty `.label.txt` files behind, to be cleaned
  up outside the server. The action removes both for every language, takes their entries out
  of each project of the model and prunes the label index. It is refused while a `.label.txt`
  still holds labels (`force=true` discards them), refused in a standard Microsoft model, and
  `dryRun=true` previews it.
- **`add-field` and `modify-field` set a table field's GroupPrompt (`fieldGroupPrompt`).**
  GroupPrompt is the caption a field shows inside a field group; outside one the Label is
  used. There was no parameter for it, so `fieldGroupPrompt` was answered with "IGNORED (not
  a recognised d365fo_file parameter)" and the XML had to be edited by hand. The new
  parameter takes a label id (`@SYS4083`) or raw text, which becomes a label as `fieldLabel`
  does. It works on fields of a table and fields a table extension adds itself; `create`
  takes it as `fields[].groupPrompt` on a table and a table extension. On `modify-field` an
  existing value is replaced and an empty string removes it. `<GroupPrompt>` is written in
  the element order shipped tables use (after ExtendedDataType, before HelpText,
  IgnoreEDTRelation and Label). The server writes it to the XML itself, as it does
  AllowEdit and IgnoreEDTRelation: on `add-field` right after the bridge has added the
  field, on `modify-field` with or without the bridge. The bridge binary is unchanged. A
  table extension cannot change the GroupPrompt of a base-table field (D365FO allows only
  Label, HelpText, CountryRegionCodes and ExtendedDataType there), so `modify-field` on
  such a field and `add-field-modification` refuse `fieldGroupPrompt` and write nothing.
- **`d365fo_file(action="modify", operation="add-query-field")` appends a field to a query data
  source.** Queries select fields through an explicit `<Fields>` list per data source, and the
  only way to extend one was rewriting the whole query with `xmlContent`. The new operation
  (`objectType="query"`) takes `dataSource` (root or embedded, any depth) or `dataSources[]` for
  several data sources of one query in one all-or-nothing call (a union query's branches keep
  identical field lists), `fieldName`, and an optional `fieldAlias`. The entry is spliced in as
  the last element of the list, so the BOM, indentation, line endings and every other byte of
  the file are preserved. It is idempotent, reports `DynamicFields=Yes` data sources as already
  selecting the field, and lists the available data sources when one is unknown or ambiguous.
  `tags` is written as `<Tags>` on the new entry (before `<Field>`, the order the platform
  serializes), and an entry that selects a column of a derived table is not taken for the base
  table's column of the same name. Two redundant phrases of the d365fo_file schema text were
  dropped to pay for the new operation in the tool-schema budget.
- **A table relation or field group can be edited in place with `d365fo_file` `modify`, so a retag no longer
  means remove and re-add.** `add-relation` now accepts `validate` (true / false, written as
  `<Validate>Yes|No</Validate>`) on tables and table extensions, not only on data entities; it is
  written in the order shipped metadata uses (after `Tags`, before `Constraints`). On a relation the
  table already has, `relationOnDelete`, `validate` and `tags` (with `tagsMode`) each change only
  that property and keep the rest, including the constraints; `tags` also retags the relation's
  constraints. Before, re-creating a relation to change its tags silently dropped its `Validate`
  line. `add-field-group` on an existing group with only `tags` retags it, where the add used to be
  skipped without writing the tags. A data-entity `add-relation` and an `add-index` of an existing
  element re-sent with `tags` (and `tagsMode`) now update only the tags, but only when the
  definition is verified to be the same (same relation definition; same index fields and, when
  sent, the same `indexAllowDuplicates` / `indexAlternateKey`); a different definition is still
  skipped, as before. On a table relation that already exists, a `relatedTable` or
  `relationConstraints` that differ from it are now refused instead of ignored, and `tags=""` is
  not treated as a retag. An in-place edit that is not skipped gives an untagged relation the
  instance default tag, like any change. The operation specs (`get_knowledge`) describe all of
  this.
- **`add-field` on a view can add a computed field (`computedFieldMethod`).** A view field
  whose value comes from a static method of the view (`AxViewFieldComputed<Type>` with
  `<ViewMethod>`) could only be written by hand. Pass `computedFieldMethod` and no
  `dataField`/`dataSource`; the type comes from `fieldType` (an EDT the index knows) or
  `fieldBaseType` (String, Integer, Int64, Real, Date, UtcDateTime, Enum, with `fieldEnumType`
  for an enum). The method must exist on the view, or arrive as `sourceCode`. The call is
  idempotent on name and method, and a same-named field that differs is refused.
- **`modify-field` on a data-entity extension edits a field in place.** `fieldLabel`,
  `fieldHelpText`, `fieldMandatory` and `fieldAllowEdit` replace the element of a field the
  extension already has, or insert it in the order the platform serializes; everything else in
  the file, BOM and line endings included, is left as it was. A new type or binding is refused.
- **On UDE, `build_d365fo_project(deploy: true)` syncs only the project's objects when the
  project asks for it, the way Visual Studio does.** Until now a deployment without `dbSync`
  either skipped the sync or, when a table, view, data entity, EDT or enum had changed,
  synced the whole database as a Release package, about 20 minutes even for one new field.
  Visual Studio instead sends a Dev package with an incremental sync of the project's own
  objects. Now, when no `dbSync` is given and the project's `.rnrproj` has both
  `DeployOnline` and `DBSyncInBuild` set to `True` (*Deploy changes to online environment*
  and *Synchronize database on build* in the project properties), the server does the same:
  tables, views, data entities, table extensions, security objects, menu items, forms and
  reports of the project, plus the inheritance root of a derived table, in the lists Visual
  Studio sends. Objects of the model outside the project, such as a discarded prototype
  table, are deployed as code but not synced. On a test environment this took 5 to 7
  minutes. Nothing changes for `dbSync: true` (full sync) or `dbSync: false`, for a
  project without both settings, for a project of another model, or on a development VM,
  where the database is local. The project is the workspace's project, the one
  `get_workspace_info` reports.
- **Query extensions can be created and filled: a joined data source, a field or a range on
  a standard query.** `d365fo_file` could index and read `AxQuerySimpleExtension` files but
  not write one: `create` had no `query-extension` object type, `add-query-field` took an
  `AxQuery` only and `add-data-source` / `add-query-range` no query at all, while the
  cross-model guard sends an agent that wants to change a standard query to a
  `query-extension`. Now `create` takes `objectType="query-extension"`
  (`"<BaseQuery>.<Suffix>"`) and writes the empty extension in the layout Visual Studio
  writes (into `AxQuerySimpleExtension`, listed under "Simple Query Extensions" in the
  project). `modify` on it takes `add-data-source` (joined to a data source of the base
  query, by default its only root, or nested under one the extension adds; the join is
  `joinField` + `relatedField`, `relationName`, or new `useRelations=true`; `linkType` is the
  join mode; new `dynamicFields=false` leaves the field list for `add-query-field`),
  `add-query-field` and `add-query-range` (`rangeValue` optional: without one the user fills
  the range in). The writer follows the 19 shipped and 40 Visual Studio-written query
  extensions: an addition to a base data source is a root entry with its `<Parent>`, one to
  a data source the extension adds goes inside it, and relations are named
  `Relation<Suffix><n>`. It reads the base query from the index or, without an index entry,
  from any package folder, checks every data source name against it and every field
  against the index (or, when the index lists no columns of the table, against the table's
  XML and its extensions), refuses a duplicate name and a join that is missing (a cross join),
  and skips what is already there. When the base query is found nowhere it refuses and
  writes nothing, because an unknown `<Parent>` only fails at build. No bridge change.
- **`add-index` writes included (covering) columns, and changes them on an existing index in
  place.** An index field takes `includedColumn: true` (or `"Yes"`) in `indexFields`, written
  as `<IncludedColumn>Yes</IncludedColumn>`: SQL Server stores the column in the index but
  does not key on it. Before, the flag could not be written at all, and the bridge's
  `AddIndex` still does not know it, so the server stamps it into the XML after the add.
  Included columns go after the key fields. Re-sending an existing index with the same key
  fields in the same order and another set of included columns rewrites only its included
  columns. The index keeps its other properties and its place in `<Indexes>`, and the
  table's `PrimaryIndex`, `ClusteredIndex` and `ReplacementKey` still point at it. The
  remove-index + add-index route clears those references. An index of included columns only
  is refused, and so are included columns on the table's `ClusteredIndex` (SQL Server does
  not allow them there). A create with `properties.indexes[].fields[]` as
  `{fieldName, includedColumn}` writes them too. Calls without `includedColumn` work as before.
  `get_object_info` on a table now lists an index's included columns apart from its key
  fields (`[CustAccount] included: [Amount]`); before, it showed them as key fields.
- **Five knowledge topics from the refreshed X++ language reference.** Each rule names the
  Microsoft Learn page it comes from. `set-based-fallback` is the Learn table of when
  `insert_recordset`, `update_recordset`, `delete_from` and `RecordInsertList` run row by row
  (non-SQL tables, delete actions, database log, overridden methods, alerts, date-effective
  tables), which `skip*` flag prevents each, and that the flags are ignored once a statement has
  fallen back. `data-access-semantics` covers the where of an outer join acting like an ON
  condition (the parent row stays, with default values, never null), `doInsert`/`doUpdate`/
  `doDelete` skipping the override, Chain of Command and the data events, `DuplicateKeyException`
  being catchable for `insert()` but never for `insert_recordset`, the ttsLevel check and
  `ttsAbort`, and the SQL statement timeout (30 minutes interactive, 3 hours for batch, services
  and OData). `extension-runtime-semantics` says that CoC on a custom X++ method of a form data
  source, data field or control compiles and never runs, that CoC wrapper and attribute-bound
  handler order is not guaranteed while `+= eventhandler` handlers run in the order added, that
  `Hookable(false)` blocks CoC but `Hookable(true)` only enables pre/post handlers, how each
  access modifier (`protected internal` included) defaults, and what `new` on an extension class
  is. `static-state-scope` says static fields and `TypeNew` are per user session, not an AOS-wide
  cache. `type-conversion-traps` covers real to int, `str N` truncation, `str2Guid` on a
  malformed string, `as` between table types, array index `[0]`, 1-based X++ against 0-based
  .NET arrays, and what X++ can do with .NET generics. Where a UDE probe of 2026-12-12 answered
  differently from Learn (`as` on an empty table buffer returned null, `List<real>` ran), the
  rule states both.
- **`validate_code(mode="syntax")` catches X++ that compiles and is wrong at run time.**
  Eight rules, each shape accepted by xppc 7.0.8358.21 and confirmed wrong on a
  10.0.2919.42 runtime, each finding ending with its Learn page: SEL012 `next` on a
  buffer fetched `firstOnly`; SEL016 a `while select` whose where tests no field (it
  is evaluated once); SEL017 a `forUpdate` select and its `update()`/`delete()` in
  different tts blocks (the ttsLevel check); EXC001 `throw Exception::Error` with
  nothing written to the Infolog; EXC002 an empty catch; TYP002 `conPeek(c, 0)`;
  COL001 a `Map` given one type (error); EVT003 a delegate that is not void or has a body
  (error). All but COL001 and EVT003 are warnings. Over the 109,171 shipped files:
  zero error-severity findings; SEL012 2, SEL016 2 and TYP002 2 hits, all real defects
  in Microsoft's code; EXC001 105, EXC002 122, SEL017 0. Proposed and not
  shipped: OP003 (`common as T` without `is`, 1,026 hits, all idiomatic downcasts) and
  `Types::AnyType` in collection constructors (shipped 569 times). EVT003 is not EVT001,
  which `docs/BACKLOG.md` keeps rejected for a different shape. TTS004 (a
  DuplicateKeyException catch around set-based statements) waits for a runtime probe.
- **`validate_code(mode="syntax")` catches date arithmetic that does not compile.** New
  rule TYP001 (error, `src/tools/analysis/typeOperandRules.ts`): `utcdatetime + int` in
  either order, and `date + date`, typed from the declarations of the same method only
  (parameters included). xppc 7.0.8358.21 rejects both; the fix names the DateTimeUtil
  call. Zero findings over the 109,171 shipped files. The validator rule inventory test
  now also counts ids in the `*Rules.ts` modules beside `validateXpp.ts`, so
  `docs/ARCHITECTURE.md` lists ENT001 and XML011 too.
- **`validate_code(mode="syntax")` catches declarations that do not compile.** New rule
  VAR001 (error, `src/tools/analysis/declarationRules.ts`): `var x;` with no value to
  infer the type from, and a `const` whose initializer is a method call or a `new`
  (xppc 7.0.8358.21 rejects both; Learn: a const needs a constant expression). Zero
  findings over the 109,171 shipped files, after narrowing the const check to an
  initializer that IS the call (WHSTests ships `const container c = [a, obj.m()];` in a
  method, and it compiles). A local redeclared in a nested block is left to the compiler:
  it needs scope (DECL001 in `docs/BACKLOG.md`). The validator rule inventory test now
  also counts ids in the `*Rules.ts` modules beside `validateXpp.ts`, so
  `docs/ARCHITECTURE.md` lists ENT001 and XML011 too.
- **`validate_code(mode="syntax")` catches C-family operators X++ does not have.** New
  rule OP002 (error, `src/tools/analysis/operatorRules.ts`): `%` and `%=` ("Invalid token
  '%'", X++ writes `mod` and `div`), and `++`/`--` used as a value (`x = y++`, `f(y++)`,
  in a condition, after `return`), since X++ has them as statements only. Macro parameters
  (`%1`), #define lines and macro bodies are never read. Zero findings over the 109,171
  shipped files. The validator rule inventory test now also counts ids in the `*Rules.ts`
  modules beside `validateXpp.ts`, so `docs/ARCHITECTURE.md` lists ENT001 and XML011 too.
- **`validate_code(mode="syntax")` warns about direct SQL built from strings.** New rule
  SEL018 (warning, `src/tools/analysis/directSqlRules.ts`): `Statement.executeQuery` or
  `executeUpdate` given SQL text built with `+` or `strFmt` from variable parts, directly
  or through a local assigned in the same method. The fix points to
  `executeQueryWithParameters` / `executeUpdateWithParameters` (10.0.17 and later, the
  methods without parameters are obsolete). Parts escaped with `sqlLiteral` or
  `comparisonLiteral`, dictionary names (`DbBackend::Sql`, `getPhysicalTableName`,
  `tableStr`, `fieldStr`) and numbers turned into text count as fixed. 97 findings over
  the 109,171 shipped files, all real concatenation, most in upgrade and setup code.
  The validator rule inventory test now also counts ids in the `*Rules.ts` modules beside
  `validateXpp.ts`, so `docs/ARCHITECTURE.md` lists ENT001 and XML011 too.
- **`validate_code(mode="syntax")` warns when a collection changes while it is being
  enumerated.** New rule COL002 (warning, `src/tools/analysis/collectionMutationRules.ts`):
  `coll.add/addEnd/addStart/remove/removeAll/removeAt(…)` inside `while (en.moveNext())`
  when `en = coll.getEnumerator()` is the enumerator's last assignment before the loop.
  Learn: an enumerator or iterator is invalid once its collection gains or loses elements.
  A change in a block that then breaks or returns, a loop that takes a fresh enumerator,
  and `Map.insert` (a MapIterator stays valid after insert) are left alone. 3 findings
  over the 109,171 shipped files. The validator rule inventory test now also counts ids
  in the `*Rules.ts` modules beside `validateXpp.ts`, so `docs/ARCHITECTURE.md` lists
  ENT001 and XML011 too.
- **`validate_code(mode="syntax")` catches three set-based and select-expression shapes
  that do not compile.** New module `src/tools/analysis/setBasedCompileRules.ts`, each
  shape rejected by xppc 7.0.8358.21, each finding ending with its Learn page: SEL013
  `delete_from` whose first join is a plain or outer join ("Only exists or notexists joins
  are allowed"; joins nested under an `exists join` are fine and stay quiet); SEL014 a
  number or string literal in the field list of the select that feeds `insert_recordset`;
  SEL015 a select expression (`(select … ).Field`) that joins another table. All three are
  errors: over the 109,171 shipped files they find nothing. The validator rule inventory
  test now also counts ids in the `*Rules.ts` modules beside `validateXpp.ts`, so
  `docs/ARCHITECTURE.md` lists ENT001 and XML011 too.
- **The `verify_d365fo_project` wiring check (`objects: ["git:<ref>"]`) follows more entry
  points through security than menu items.** The security column only covered menu items,
  so a changed menu item extension, service or public data entity showed `–` there, and a
  service operation or an OData entity no role could reach passed as wired. The column,
  now "Security (entry points)", also covers: a menu item extension, through the
  privileges, duties and roles of the item it extends (model files and index), every
  operation of a changed service (each one needs a `ServiceOperation` grant, the first
  that does not reach a role is reported as `❌ operation <name>: ...`), and a data entity
  with `IsPublic` Yes, through the `DataEntityPermissions` of a privilege. The service and
  entity grants are read from the model's own privilege files, because the index keeps
  neither the service of an operation nor entity permissions. Their duties and roles come
  from the model files and the index, as for menu items.
- **New `modify-index` operation for `d365fo_file` on table and table-extension objects.**
  Changes `AlternateKey`, `AllowDuplicates`, `Enabled`, `ValidTimeStateKey` and/or
  `ValidTimeStateMode` on an existing index without touching its field list or any other property. The previous workaround — `remove-index` + `add-index` —
  silently drops the table's `PrimaryIndex` back-reference, requiring a repair `modify-property`
  call afterwards. `modify-index` patches only the named properties in the `<AxTableIndex>`
  block in place, in the platform's element order. At least one of `indexAlternateKey`,
  `indexAllowDuplicates`, `indexEnabled`, `indexValidTimeStateKey` or
  `indexValidTimeStateMode` is required; a missing index is a failure, not a skip.
  Example: `d365fo_file(action="modify", objectType="table", objectName="ContosoRentTable",
  operation="modify-index", params={"indexName": "StagingIdx", "indexAlternateKey": true})`.
- **`d365fo_file(action="create")` writes workflow categories, workflow types and workflow
  approvals.** New objectTypes `workflow-category` (AxWorkflowCategory), `workflow-type`
  (AxWorkflowTemplate, "Workflow Type" in Visual Studio) and `workflow-approval`
  (AxWorkflowApproval). The server had no writer for workflow metadata, so an agent asked
  for an approval workflow wrote the XML by hand. The shapes follow the files shipped in
  PackagesLocalDirectory, and the platform's metadata reader writes each one back unchanged.
  A workflow type needs `category` and `document`, an approval needs `document`, and the
  create is refused without them. A type lists its approvals and tasks in
  `supportedElements`. An approval takes the action menu items of its outcomes, with Deny
  written disabled and RequestChange enabled only when it has a menu item. Cross-references
  are written verbatim. The objects go in the project folders Workflow Categories, Workflow
  Types and Workflow Approvals, and `project add-object` finds them. Parameters:
  `get_knowledge(kind="op-spec", topic="workflow-type")` (and the other two). Workflow tasks
  are not covered yet.
- **`d365fo_file` renames a class, table, EDT or enum with its references (`operation:
  "rename-object"`).** An agent used to rename by hand: create a copy, edit every reference
  with replace-code, delete the old file, and often forget the project entry. The new modify
  operation takes `newObjectName` and is a dry run unless `dryRun: false`: the reply lists
  every planned edit by file and line. It renames the file and its root `<Name>`, moves the
  `<Content Include>` in every project of the owning model that lists it, and rewrites the
  references in the X++ and metadata of the workspace models, read from the files on disk.
  Only references that can only mean this object are rewritten: exact-case identifiers that
  are not a member, a string or a comment, and the elements that name an object of that
  kind (`<Table>` / `<RelatedTable>` for a table, `<ExtendedDataType>` for an EDT, …), so a
  field, data source or form named after the object stays as it is. Other occurrences are
  listed for review. Labels are not touched. Refused for objects of a standard model or of a
  model the workspace does not develop, for objects extended from such a model, and for
  objects with a metadata extension (`Name.Suffix`). Applied all or nothing, and only as
  a call of its own: inside `operations[]` it is refused before anything is written. The
  compiler's copy of the old name in `XppMetadata` is removed, so a Visual Studio build no
  longer deploys the old object beside the new one.
- **Knowledge entries can record where their rules were verified (#1425).** `KnowledgeEntry`
  has an optional `sources` field: an xppc compile probe (`version`, `date`), a runtime probe
  (`platform`, `date`), a Learn page (`url`, `msDate` as read from its `ms.date`) or a file of
  this repo that enforces the rule (`path`). It is for maintainers and the audit only: no
  `get_knowledge` formatter renders it, so it costs the model no tokens. `npm run
  eval:knowledge-audit` now fails a new entry without sources and checks each source's shape
  (Learn URLs on `https://learn.microsoft.com/`, ISO dates, code paths that exist). The 100
  existing entries without sources are grandfathered in
  `eval/knowledge-sources.grandfathered.json`, a sorted list that may only shrink: an id that
  gains sources or no longer exists must leave it. `operators-precedence`, `reserved-words` and
  `intrinsic-functions` carry sources from day one.

### Fixed
- **The bridge no longer writes a made-up or reserved enum value.** Its batch `add-enum-value`
  wrote 0 when the value was missing, a duplicate of an existing member, and quoted a 0-250
  limit that does not exist. It now refuses a missing value, and `add-enum-value` and
  `modify-enum-value` refuse 255, which xppc reserves, and `modify-enum-value` a value that is
  not an integer. No published tool reached the batch path. Rebuild the bridge after updating
  (`npm run bridge:build`). (#1478)
- **A table without a TableGroup is shown as Miscellaneous.** The index said Main, which is not what
  the platform takes a missing one for, and the statistics behind `prepare` and `validate_code`
  could not tell how many tables leave it out. Rebuild the index to correct both.
- **`get_knowledge` and SEL017 say when the ttsLevel check fails.** Both claimed that updating a
  record selected in an earlier transaction is always rejected at run time. A test shows that
  only a pessimistic lock does that; with optimistic concurrency, the default, the risk is an
  UpdateConflict.
- **The figures on shipped extensible enums in `get_knowledge` are current.** They were those of an
  older installation (688 instead of 2,130).
- **A failed `atomic` batch removes the extension it created.** It left an empty extension on disk
  and in the project. A property set on a form data source to its default is no longer reported
  as missing from the file, and a label on a base field no longer passes for the table's own.
- **A module reference added in Visual Studio counts at once.** The label search and the check of
  references went by the set read first, until the server restarted. Both now also work when
  the packages folder is not named `PackagesLocalDirectory`, as in a UDE.
- **A label search for a text with `%` or `_` lists the exact label first.** Such a query had no
  order, so the result limit cut at random.
- **`add-relation` on an existing relation that already has the values sent is reported as skipped.**
  It was counted as an applied operation, with nothing written.
- **An operation on an extension finds the member an earlier one renamed.** `add-field`, `add-index`
  and `add-enum-value` on an extension add the model's prefix. `modify-index`, `remove-index`,
  `modify-field`, `modify-enum-value` and others with the short name answered "not found", and
  `add-index` or `add-relation` with the short field name was written pointing at no field. The
  name is now corrected, and the reply says so, unless the base object has a member of that name.
- **The first `get_workspace_info` of a session is fast.** Looking for the Visual Studio project
  walked the same folders up to six times. In a large repository beside 27 models it took
  11.6 s and now takes 0.9 s (median of 5 runs). The same holds for the first write, which
  needs the project too.
- **A configuration file saved in the ANSI code page is reported and never written back.**
  Windows PowerShell 5.1 `Set-Content` saves like that. Non-ASCII characters of the `.env` or
  `d365fo-mcp.json` were lost, and an edit of the `.env` saved the loss. The first tool result
  now names the file; save it as UTF-8. `ENV_FILE` naming a file that does not exist is named
  in the first-run hint, which only said to run setup.
- **Creating a class keeps every field and comment of its body.** With the methods inside the
  class braces, `d365fo_file(action="create")` dropped a field whose line had a `(` (a literal
  such as `'(none)'`, `new Map(…)`), a comment behind the `;`, or a second line, and every
  comment and attribute above a field. It reported success, and the build then said the field
  is not declared. Fields now stay as written. Check classes created this way for lost fields.
- **A table create with its own `AutoReport` (or another standard) field group works through
  the bridge.** The bridge failed on the second group of that name, and the fallback writer left
  out `ReplacementKey`. The caller's group now replaces the default one, and the fallback sets
  the key too. Needs the new bridge build.
- **The duplicate-label warning for a data entity compares label texts, as xppbp does.** It
  compared label ids, so `@SYS333909` passed next to `CustCustomerEntity`, whose `@SYS11307`
  says "Customers" too, and the build then reported `DataEntityDuplicateLabelCheck`. Entities
  without `DataManagementEnabled=Yes` are no longer named: the rule does not look at them. The
  warning now also comes with `modify-property Label`.
- **The "STOP" of `labels(action="search")` counts from the last work on an object.** It counted
  every search of the last 30 minutes, so the first search of a new task could be told "that
  was label search call 5", and it claimed that another wording cannot find anything new.
- **`get_workspace_info(diagnostics=true)` counts the indexed models.** It always said "across 0
  model(s)", because it read the checkpoint of a running index build.
- **A re-index no longer reports an object deleted through `d365fo_file` as "deleted from disk".**
  The delete removed its symbols but not the record that the file had been indexed.
- **`run_bp_check` names the rule of a line that carries none when its text says which.** With two
  such rules in one run every line read `one of A, B`. A line with the catalog's text of one rule
  is now that rule's, and the line left over goes to the rule left over.
- **`validate_code(mode="references")` refuses an enum value that only another enum has, and accepts
  `TableGroup::Main`.** `ModuleAxapta::Other` passed, because some compiled extension in the same
  package adds a value `Other` to another enum, and the build then failed. A compiled value now
  counts only in an extension of its own enum. `TableGroup` is a kernel enum without a metadata
  file and was reported as missing.
- **Creating a `business-event` writes the class you send.** `sourceCode` was dropped for a template,
  with a success reply. Without `sourceCode` the template is now one class with its methods apart
  and `label`/`helpText` in its `[BusinessEvents]` attribute; it used to hold the contract class too,
  which ended up as a method `method1`. The default module is `ModuleAxapta::General`: the former
  `Other` does not exist. The contract class remains yours to create.
- **The number sequence and business event examples compile and take effect.** `get_knowledge` and
  `generate_object(pattern="number-seq-handler")` now show the subscriber that registers the
  module; they named a method `initModules` that does not exist, and without a subscriber
  `loadModule()` never runs. `NumberSeqFormHandler::newForm` gets the form data source as its third
  argument. The business event pattern names its contract in the attribute, has label ids without
  `@`, and a public `buildContract()`.
- **`find_references` names the event of a handler whatever the case of `delegateStr`.** A handler
  written with `delegatestr(...)` was listed under "(unknown event)".
- **Raw text in `developerDocumentation` becomes a label on create.** On a table, data entity or map
  it was written as text without a word, and xppbp then reported BPErrorLabelIsText. It is now
  resolved like `label`; so is the `helpText` of a business event.
- **A scaffolded report builds without best-practice findings on its temporary table.** The table has
  no index now; its unique index on `RecId` was reported (BPErrorTableNaturalKeyWithRecordID).
- **A field whose EDT has a relation of its own is marked as migrated.** A created table got the
  table relation, but xppbp still reported BPErrorEDTNotMigrated and BPUpgradeMetadataEDTRelation;
  the field now also gets `IgnoreEDTRelation = Yes`.
- **The parameters of a scaffolded report are named as in its contract.** The dataset, the report and
  the design called them `<dataset>_ds_<parameter>`, a name no shipped report uses for a dataset
  parameter. Parameters of a second dataset are declared on the report too. Reports created
  earlier keep the old names.
- **`get_knowledge` returns what you asked for, whole, and every topic of a batch.** The keyword `er`
  counted as found in `event-handlers` or `number`, so Electronic Reporting came with many
  answers; a word under four letters now counts only as a whole word, and entries far below the
  best match are left out. The first of several `topics` used to take the whole answer; each now
  has an equal share. Entries that do not fit are named by id instead of being cut in half. The
  answer for "number sequence" went from 17,026 to 12,351 characters, "er" from 12,081 to 3,083.
- **`get_knowledge(kind="error")` explains BPErrorEDTNotMigrated and "'X' is not declared".**
- **`generate_object(pattern="systest")` honours `className` and knows static methods.** The name was
  ignored without a word, and a static method got an instance of its class.
- **A scaffolded report shows labels as column headers.** They were field names; now it is the label you
  pass, else the one of the EDT. In the data provider, a parameter named like a table becomes
  `<name>Filter`, since X++ would take it for the table.
- **A scaffolded form keeps the field order of the table.** It was alphabetical. A DetailsMaster shows each
  field on one tab instead of both, and the warning about a missing `Overview` field group
  appears only when the table has none.
- **`get_workspace_info` lists only model files as recent or uncommitted.** Any XML in the opened folder
  counted, such as a build file or test data. Now the file must be in an `Ax…` or `Descriptor`
  folder and not under `fixtures`.
- **`labels(action="info")` without a filter lists your own model's label files first.** It listed all
  installed ones alphabetically and was cut off before reaching yours. It now shows 40 and says
  how many more there are.
- **Shorter and truer replies on create.** The note that another label has the same text respects case
  ("lines" is not "Lines"). Creating several labels gives the result per label, not the start of
  a list of other files. The advice on a missing project appears in full once per session. The
  collision check no longer names the same object twice.
- **A create reply no longer recommends a `modify` call that is refused.** After creating a business
  event it named `objectType="business-event"`, which `modify` does not take; it now names `class`.
  For types without `modify` (service group, tile, KPI, macro, configuration key, security policy,
  workflow types) it says nothing. The call offered for an object that already exists follows the
  same rule.
- **Creating a table with `unique: true` on an index no longer says that was not written.** An
  index is unique unless `allowDuplicates` is set, so the file had what you asked for.
- **The report scaffold says that `processReport()` is a stub.** It ended with "task is COMPLETE",
  though the report stays empty until you fill in the data provider.
- **`run_bp_check` says why xppbp skips enums, configuration keys, license codes or services.**
  It processes an object only when a rule enabled in the model's `AxRuleSet/BPRules.xml` covers its
  kind. The reply said the model might have no such object, or that xppbp skips some without a
  known cause; now it names the rule list, the kinds left out when the numbers allow it, and
  `BPErrorUnknownLabel` as a rule that would cover enums, configuration keys and license codes.
  Aggregate dimensions and measurements no longer count as unknown to xppbp: it checks them when
  a rule for them is enabled.
- **`run_bp_check` shows the place and the message of findings whose line names no rule.** For
  `BPErrorUnknownLabel` the reply said "printed no element path for this rule" and left out the
  line with the object and the label. Such lines now go to the rule that was only counted, or
  name the rules they can belong to when more than one was.
- **`create` refuses what the platform cannot read back.** A misspelled `edtType` ("Reel")
  became a string EDT, or without the bridge a file with that word as its type; now the valid
  types are named, and `Time` works without the bridge too. An empty element for an enum,
  number or yes/no property (`<TableGroup></TableGroup>` in `xmlContent`) makes the whole file
  unreadable and is refused.
- **`create` of a data entity says when another entity has the same label.** Only xppbp told
  (`DataEntityDuplicateLabelCheck`). The reply names the entities.
- **`create` with `operations[]` writes nothing when an entry can never run.** An unknown
  operation, an invalid value or an entry that changes nothing was found when its turn came,
  with the object already on disk and the rest not attempted. Every entry's arguments are now
  checked before the create.
- **Hints say what is true for the object at hand.** A form control search advises adding a
  control inside only where the type holds controls. `run_bp_check` no longer tells to pass
  an element name that xppbp does not have, nor that it printed no path when the path stands
  elsewhere in the output. `delete` speaks of project entries only when it removed some, a batch
  does not ask for a field group for a field it removes, and `create` says that `sourceCode`
  beside `xmlContent` is ignored.
- **The `create` contract names every property that is read.** For report, menu, macro,
  business event, configuration key, data entity extension, aggregate measurement and license
  code it said "takes no extra `properties`"; the table contract lacked `configurationKey`,
  `replacementKey` (default: the primary index), `clusteredIndex`, `formRef`,
  `supportInheritance` and the audit fields.
- **Raw help text becomes a label reference, as a raw label does.** `helpText` of a table field,
  EDT, enum and menu item was written as text without a note. A label created this way names an
  existing label with the same text that the model can use. `labels` write actions without
  `model` use the one that owns the label file, and a wrong argument is told in words, not as a JSON dump.
- **`prepare` offers the extension that fits the object.** For an EDT or an enum it advised a
  class extension; now each type gets its own element (`edt-extension`, `enum-extension`,
  `view-extension`, `menu-extension`, …), and `mode="change"` takes the menu types and the
  other published types instead of answering with a validation error. `mode="create"` looks
  labels up by the parts of the name and the subject of the goal and says what it searched,
  names `get_object_info` instead of tools that are not published, and counts a property with a
  stated value as set ("TableGroup: set by 0% of standard tables" stood next to "Main (49%)").
- **`add-index` with `indexAlternateKey` says when the table has no ReplacementKey.** Only the
  build told (`BPTableWithRecIdIndexMissingReplacementKey`). The reply names the call that sets
  it, unless a later entry of the same batch does. The note about two equal title fields now
  also covers a table extension that repeats a title field of its base table, and a batch that
  stops halfway.
- **`modify-property` sets any plain-value property of a member, in the place where the
  platform reads it.** An absent property of a field, index, relation or enum value
  (`Fields.Description.AllowEditOnCreate`, `Relations.CustTable.Validate`) was refused or left
  to the bridge; now it is written in the metamodel's order and its value is checked. The same
  holds for every property of a form's Design (`HideToolbar`, `ColumnSpace`), where only some
  were known, and for the properties of menu item and data entity extensions, which are
  recorded as property modifications. A path to a collection (`FieldGroups.A.Fields`) is
  refused instead of getting text written into it.
- **`modify-property` on a class changes `extends`, `implements`, `abstract` and `final`.**
  They stand in the class header, but the bridge set them on the metamodel object and reported
  a success that changed nothing. The header is now edited, and what the compiler rejects is
  refused: an `[ExtensionOf]` class that is not final or that extends another class, and a
  class both abstract and final.
- **An EDT extension can change `StringSize` of a root EDT, and takes only properties of its
  base's type.** Every size change was refused with "not extensible (IsExtensible = false)",
  a property no EDT has. A size on a derived EDT is allowed when an EDT it extends has
  `StringSizeIsExtensible=Yes`; `DisplayLength` is allowed on any. `NoOfDecimals` on the
  extension of a string EDT was stored without a word and is now refused. `create` makes the
  same checks as `modify`, and refuses a `propertyModifications` value the property does not
  take.
- **Two title fields on the same field are pointed out.** Setting `TitleField1` to the field that
  `TitleField2` already holds was reported as a plain success, and `BPErrorTableTitleField2NotDeclared`
  came up only in the best-practice run. `modify-property` and create now say so. The write itself is
  not refused: 568 shipped tables are like that.
- **`modify-property` with a path changes the element the path names, or nothing.** Only the last
  part was used: `Fields.A.Mandatory` changed another field when that was the only one stating
  `Mandatory`, and `Design.Grid.Caption` changed the caption of the whole form, both with a
  success reply. Every part is checked now. A path that names nothing, or several elements, is
  refused with the places where the property stands. `Grid.Visible`, `Grid/Visible` and
  `Design.Controls.Grid.Visible` all name the control `Grid`. A path that skips a level
  (`DataSources.Status.Enabled` for a range) no longer works: write it in full.
- **An extension no longer stores property names that its base object does not have.**
  `modify-property` on a table, form, enum or EDT extension and `propertyModifications` on create
  took any text. The compiler does not report such a name, so the change had no effect and nobody
  was told. Names and values are now checked against the metamodel and refused with the valid
  ones, also for a relation (`Relations.<name>.<property>`) and a control of the base form.
  Extensions written earlier are not cleaned up.
- **`modify-property` no longer writes a table's property onto one of its fields.** `Visible` on a
  table that does not state it changed the `Visible` of its only field that did, and reported
  success. On tables, EDTs, enums, queries, views, maps, data entities and security objects a
  name now means the object's own property. One it does not have is refused with the list of
  those it has.
- **Every plain-value property can be set on a table, EDT, enum, query, view, map, data entity and
  menu item.** `create` and `modify-property` knew a handful of names per type and left out or
  refused the rest, for example `userUpdate` of a query, `style`, `displayLength` and `helpText`
  of an enum, `configurationKey` of a view or an EDT and `tableGroup` of a map. Maps can be
  changed with `modify-property` now. `StateMachine` on a display or output menu item is refused:
  only action items have it.
- **`create` of a security privilege takes `entryPoints`.** The list was ignored. Each entry is
  `{objectName, objectType?, name?, accessLevel?}`; type and level default to the privilege's own.
  A wrong type or level is refused and nothing is written.
- **A property is written where Visual Studio reads it.** The platform drops an element that stands
  out of order, or one next to it, without an error, and the order kept here for tables and data
  entities was wrong in places. Adding `Modules` to a table lost its `ModifiedBy` and
  `ModifiedDateTime`, `Visible=No` was lost itself, and an EDT created without the bridge lost
  its `Extends`. The order now comes from the platform's own metadata classes. Files written
  earlier are not repaired: check such tables and EDTs in Visual Studio.
- **A project file is read again after every change.** The list of objects in a `.rnrproj` was
  cached by the time of its last change only. After two writes within one clock tick the server
  went on using the older list, so an object just added or removed could be reported the
  wrong way round.
- **Configuration saved by Windows PowerShell is read.** PowerShell 5.1 writes a byte order mark
  (`-Encoding utf8`) or UTF-16 (`>`). `d365fo-mcp.json`, `secrets.json` and `.mcp.json` in
  either form were refused as invalid JSON, and a UTF-16 `.env` counted as empty without a
  word, so the server ran without those settings. XPP configs and project rules are read the
  same way now. A `.env` that mixes both encodings (`>>` does that) is reported: index builds
  and the CLI stop until it is saved as UTF-8, and the server no longer rewrites it.
- **A configuration file that cannot be read is reported to the agent.** With a typo in
  `d365fo-mcp.json` the server told it that no configuration was found and to run setup, or
  said nothing when an index existed. The first tool result and `get_workspace_info` now name
  the file and the error, and no longer call the configuration valid. Applies to a server
  that a client starts over stdio; an HTTP server writes it to its log.
- **The `data-entity-staging` pattern generates a custom copy that an import really calls.** It put
  `copyCustomStagingToTarget` as an instance method on a class of its own, where data
  management never looks, and it updated staging rows it had not selected for update. It is now
  a static method on the entity, returns the inserted and updated counts, writes the reason of
  a failed row to the staging log and takes failed and validated rows on the next run. The reply says that
  it runs only with set-based processing on. The `data-entity-methods` topic describes it too.
  Move code generated before to the entity.
- **The `service-class-ais` pattern validates before it updates or deletes.** Only its `create`
  did; `update` and `delete` skipped `validateWrite()` and `validateDelete()`. Its header said
  the class is called over OData: it is a custom service, at `/api/services`.
- **Enums with more than 251 values can be created, and value 255 is handled.** `create` refused
  every enum over 251 members because Learn states that limit. The compiler has no such limit:
  enums of 300 members compile, extensible or not (xppc 7.0.8358.21). What it does refuse is the
  value 255 ("Value '255' is reserved and cannot be used"), which nothing here knew. Automatic
  numbering in `create` and `add-enum-value` now goes from 254 to 256, and an explicit 255 is
  refused with nothing written, on an enum extension too.
- **Two `get_knowledge` rules no longer repeat errors in the Microsoft reference.** An invalid `as`
  between tables returns null, and `new` on a static class compiles and returns an object.
- **The prompts show X++ that compiles, and names that exist.** `xpp_data_entity_guide` put four
  attributes on the entity class that the platform does not have, left out an argument of
  `SysComputedColumn::returnField`, created the entity as a `view` and named the wrong
  property for the OData URL (it is `PublicCollectionName`). `xpp_sysoperation_guide` made
  `postBuild` and `postRun` protected, which the compiler refuses, used labels that do not
  exist, swallowed an exception and tested through the dialog; it now lists
  `ReliableAsynchronous` too. `xpp_security_guide` named a role and duties no build has and
  never wrote the privileges; it now creates menu item, privileges and duties with
  `d365fo_file`. The `data-entity` pattern of `generate_object` had the same mistakes.
- **The `security-privileges-duties` topic names privileges as Microsoft does.** The access level
  is a suffix, `MyObjectView` and `MyObjectMaintain`, as the privilege generator already
  writes it. Its XML example had elements a privilege does not have, and its table check called
  a method that does not compile; it is the global `hasTableAccess(tableNum(X), AccessType::View)`.
- **Generated code shows the right messages.** A generated report contract answered an empty
  mandatory parameter with "Comparison" and a wrong date range with a text about subledger
  journals. The service and business event templates and one knowledge example used three
  label ids the platform does not have. Each now uses a standard label that says what is wrong.
- **The server no longer recommends `suggest_edt`, a tool it does not publish.** The system prompt
  and two messages name `prepare(mode="create", fieldsHint=[...])` instead.
- **Knowledge topics no longer contradict each other on twelve points.** Each was settled by a
  test run, the platform source or Microsoft Learn. Now everywhere: `forUpdate` and
  `selectForUpdate` take no lock under optimistic concurrency; the `skip*` flags do prevent their
  own cause of a set-based fallback; changing a configuration key needs maintenance mode and a
  database synchronisation, not a recompilation; static class methods can be wrapped with Chain of
  Command; an extension class is `final`, or `static` when it holds only static methods; a test
  method needs `[SysTestMethod]` or a name starting with `test`, either will do; the entity categories are
  `Master` (the default), `Reference`, `Document`, `Transaction`, `Parameters` and
  `Configuration`, also in the data entity prompt; print settings may be fetched before `super()`.
- **Three knowledge examples follow the rules of their own topics.** Direct SQL passes its values
  with `executeQueryWithParameters` instead of building the text, parallel batch adds SysOperation
  tasks with `addTask` to a new job, and the financial dimension examples read the dimension from
  a parameter instead of a hard-coded name.
- **Knowledge topics no longer name APIs the compiler refuses.** Corrected: `NotExistsJoin` to
  `NoExistsJoin`, `SecurityRights::hasMenuItemAccess(menuItemStr(X), ...)` to the global
  `hasMenuItemAccess(menuItemDisplayStr(X), ...)`, `SysGlobalObjectCache.set()` and a
  four-argument `find()` to `insert()` and `find(owner, key)`. The print management topic told
  you to override three controller methods that do not exist and swapped the enum
  `PrintMgmtDocumentType` with the class `PrintMgmtDocType`. The advice to `return error()` from
  a posting `validate()` is now `checkFailed()`: `error()` counts as true and let posting go on.
- **The `validate()` of a generated report contract now runs.** The report generator wrote the
  mandatory and date range checks into the contract but not `implements
  SysOperationValidatable`, and the framework calls `validate()` only through that interface, so
  a report started with empty mandatory parameters. The contract example of the
  `sysoperation-ui-attributes` topic had the same gap. For contracts generated earlier, add the
  interface to the class declaration.
- **The server no longer recommends `SysEntryPointAttribute` for SysOperation services.** The
  `deprecated`, `custom-services` and batch topics and the SysOperation prompt called it required
  or correct, as did a comment in the custom service template, while the
  `sysoperation-ui-attributes` topic forbade it. The compiler warns that it is obsolete there
  too, so all of them now say to leave it out.
- **Examples and templates no longer use two other obsolete calls.** The dialog template and the
  currency conversion example used `systemDateGet()`, which the best practice check reports as
  `BPUpgradeCodeSystemDate`; they use `DateTimeUtil::getSystemDate(...)`. The SysDa examples used
  `SysDaSearchStatement.next()`; they use `findNext()`.
- **The `sysextension` topic no longer contradicts itself about `ExportMetadataAttribute`.** One
  rule said the attribute registers a class with SysExtension, another that it does not exist.
  It exists, and belongs to the other plug-in framework, `SysPluginFactory`. The topic now tells
  the two apart, names the `using System.ComponentModel.Composition;` the attribute needs, and
  has a compiled and executed SysPlugin example.
- **A security policy made by `create` filters the tables in `constrainedTables`.** They were
  listed without `<Constrained>Yes</Constrained>`, and the platform reads that as No: the policy
  built clean and restricted nothing. Every listed table is now constrained; pass
  `constrained: false` for a table that only leads to the ones nested under it. Policies created
  by an earlier version need `Constrained` set to Yes on each such table.
- **`create` no longer drops keys inside list entries without a word.** A view field with its own
  `dataSource` was bound to the query's root data source, a query range with `enabled: false` was
  written active, a data entity's field lost `label`, `mandatory` and `allowEdit`, and the tables
  nested under a security policy's `constrainedTables` were left out. These are now written, as
  are `aggregation`, `label` and `helpText` of a view field and `status` and `label` of a query
  range. A key the create still does not write is listed in the reply with the entry it is in, for
  every object type. A data entity field that names a `dataSource` other than `primaryTable` is
  refused: a new entity has no other. So is an object with more than a name where the list takes
  plain names (`gridFields`, `primaryKeyFields`, `duties`, …): the rest was dropped.
- **Flags and enum values inside those entries are checked.** `unmapped: "Yes"` on a data entity
  field made a mapped field, and an unreadable `autoPopulate` of a field group or
  `enableIdempotence` of a service operation was ignored. Yes/No, true/false and their text
  forms are accepted; anything else is refused.
- **`mandatory: true` on a field of a data entity extension is written as `Yes`.** It was written
  as `true`, which the platform cannot read.
- **A query field with a `name` of its own keeps it.** `fields: [{name: "Amount", field:
  "AmountCur"}]` was written under the name `AmountCur`.
- **`create` refuses a list it cannot read, instead of writing an object without it.**
  `enumValues: "A,B"`, `fields: {name: "A"}` and the like gave an empty enum or table and the
  answer "Created"; an entry without a name became `<Name>undefined</Name>`, and
  `privileges: [{name: "A"}]` on a duty became `[object Object]`. Every list of every object type
  is now checked before anything is written, with the property, the entry and the expected shape
  in the message; `action="generate"` does the same. What can only mean one thing is accepted:
  a list sent as JSON text, `enumValues: ["A", "B"]`, and "A, B" or `{name: "A"}` where plain
  names are expected. Also refused: a relation without `constraints`, an index without `fields`,
  a form section without `caption` (it was written as "undefined"), `mappings` of a map without
  `mappingTable`, `fields` or `ranges` of a query without `dataSource`, `fields` of a view
  without `query`. A privilege given an `accessLevel` but no `targetObject` or `dataEntity` says
  that nothing was granted.
- **A table whose fields come as JSON in `sourceCode` gets them.** With the bridge the JSON was
  ignored and the table created without fields. For every other type JSON in `sourceCode` was
  dropped and is now refused.
- **Create names every property it did not write.** `d365fo_file(action="create")` answered
  "Created" and dropped what its writer does not read: `allowCrossCompany` on a query, `style`
  on an enum, `validTimeStateEnabled` on a view, `createdBy` on a table extension,
  `description` on a role, `entryPoints` on a privilege, anything nested under `Properties`, and
  any misspelled key. The reply now lists them as "NOT in the file", for every object type, with
  or without the bridge, and so does `action="generate"`. `extends`, `isFinal` and `isAbstract`
  of a class are listed as missing from the X++ class header, the only place the compiler reads
  them. With `xmlContent` the reply lists the `properties` it ignored. The values themselves are
  still not written. `action="modify"` sets some of them afterwards (a query's
  `AllowCrossCompany`, a role's `Description`, a table extension's `CreatedBy`) and refuses the
  others (an enum's `Style`, a view's `ValidTimeStateEnabled`).
- **An EDT created with `baseType` gets that type.** Only `edtType` was read, so
  `baseType: "Real"` created a string EDT and said nothing. `baseType` is now taken as `edtType`.
- **`create` refuses a value the platform cannot read, instead of writing an unreadable file.**
  `tableGroup`, `cacheLookup` or `tableType` `99`, `createdBy: "maybe"` on a table and
  `stringSize: "abc"` on an EDT were written as they stood and answered "✅ Created"; the platform
  cannot open such a file. `saveDataPerCompany: "maybe"` was written as `No`, and a wrong value on
  a query, view, map or privilege vanished without a word. The enum, Yes/No and whole-number
  `properties` of these types and of enums, menu items, data entities, duties, roles and table
  extensions are now checked against the metamodel first. The refusal names the valid values and
  nothing is written. A member given by number or in another case is written in the platform's
  spelling, `Report` on a menu item as `SSRSReport`. The same check runs on `xmlContent`, and on
  `tableGroup` and `tableType` of `generate_object` for a table.
  Without the bridge, `saveDataPerCompany: false` was written as `false`, and a key in PascalCase
  (`TableGroup`) was ignored and `Main` written; both now land as asked.
- **`modify-property` refuses a value the platform cannot read, instead of damaging the file.**
  `tableGroup=99` made the platform's serializer throw halfway through the file: the table kept
  its first 520 bytes and lost its fields, indexes and methods. `needsRecord=true` on a menu item
  was written as `true`, which the platform cannot read back (it takes `Yes`), so the object no
  longer opened; `createdBy=maybe` was written as `No`. Enum, Yes/No and whole-number values are
  now checked against the metamodel before anything is written, on tables, views, maps, enums,
  EDTs, queries, menu items, data entities and table extensions. A wrong one is refused with the valid values, and
  a right one is written in the platform's spelling (`1` → `Yes`, `RegularTable` → `Regular`).
  On a data entity `EnableSetBasedSqlOperations` takes `No` or `Auto`: `Yes` was written although
  no such value exists, and `Auto` was refused.
- **A `modify` whose write breaks off halfway puts the original file back.** The reply says the
  write failed and nothing was changed. Before, the cut-off file stayed on disk.
- **`modify-property` no longer calls a correct write failed when the value is the default.**
  The platform writes no element for a property at its default, and the check after the write
  knew the defaults of only some table and data entity properties. So `isExtensible=false` or
  `useEnumValue=Yes` on an enum, `createdBy=No` and the other audit fields on a table,
  `allowCrossCompany=No` on a query, `objectType=Form` or `openMode=Auto` on a menu item and
  `stringSize=10` on an EDT were written and then reported as "NOT in the file … Treat this
  write as failed". A Yes/No given as `1`, or an enum given by number, got the same answer.
  The defaults now come from the platform metamodel for tables, views, maps, enums, EDTs,
  queries, menu items, data entities, classes, privileges, duties and roles. Modifying an enum
  also stops saying it restored `UseEnumValue=Yes`, which was never lost.
- **A model-wide best-practice check says what it did not check.** `build_d365fo_project(
  bpCheck:true)` and `run_bp_check` answered `✅ BP Check passed` although xppbp does not
  check EDT, enum, view, query and data entity extensions, tiles, workflow objects, security
  policies and others, and passes over them in silence. The verdict line now names them (or
  counts them per kind when there are more than 8). xppbp also skips objects of kinds it does
  know, for example all 169 enums of the `Tax` model; when it processed fewer objects than the
  model has, the verdict is `INCOMPLETE` with both numbers instead of a pass; a check of such an
  object by name says that xppbp may have skipped it. With
  `"git:<ref>"`, a change of only such objects is no longer reported as "no object differs",
  and a batch no longer counts unchecked objects as checked.
- **`run_bp_check` no longer reports a clean object as "completed with issues".** For a check
  of named objects xppbp prints the names of all enabled rules, and the reply read those
  `BPError…` names as findings. It now prints only their number, about 3,000 characters less
  per object, and the findings baseline is recorded for clean objects too.
- **`run_bp_check` can check an EDT.** It passed `edt` to xppbp, which refuses that type (its
  name is `ExtendedDataType`), so every EDT came back `NOT CHECKED`. A name given without
  `objectType` now also finds menu items, menu extensions, security privileges, duties and
  roles, service groups, configuration keys and license codes, and `"git:<ref>"` checks them
  instead of counting them as having "no BP element type". A data entity given without its type
  is checked as an entity, not looked up as a view. When xppbp finds no object of the name, the
  reply says nothing was checked instead of "completed with issues".
- **`get_object_info(objectType="enum")` reports the number each member stores, not its
  position in the list.** For an enum with `UseEnumValue=No` (every extensible enum) the C#
  bridge answered 0, 1, 2 in declaration order: `AtlIntercompanyOrderType` read as
  PurchaseOrder=1, SalesOrder=2, while the metadata and AXDB hold 2 and 1. Over the 8,228
  shipped enums, 2,894 of 37,415 members in 413 enums were wrong; now none. The reply also
  says that a database may number an extensible enum differently, and names members that store
  the same number (usually a forgotten `<Value>`). Without the bridge, the reader called every
  extensible enum `Extensible: No` and an enum with no `<UseEnumValue>` `No` instead of the
  default `Yes`; both are corrected. The `extensible-enums` knowledge topic and the `enum`
  op-spec now say what unnumbered members really do: a full build refuses them
  (`Duplicate value '0' detected`) unless `UseEnumValue=No`; then a closed enum's members are
  all 0, and an extensible enum's are numbered apart by the database synchronization.
  **Rebuild the C# bridge** to get the corrected numbers (see docs/SETUP.md).
- **`modify-enum-value` no longer calls a good write failed.** The check after the write
  answered `❌ Verification: … is NOT in the file … Treat this write as failed` when
  `enumValueInt` was 0 (the file leaves a 0 out), when the same call renamed the member (it
  looked for the old name), and when the name was passed in another case.
- **`labels(action="search")` no longer says "Nothing reusable here" when a usable label exists.**
  The verdict came from the rows shown, in relevance order, so a search for "Draft" listed ten
  labels of other models and advised creating one, although SYS has exactly that text further
  down. Labels the model can use are now listed and recommended first, exact texts before partial
  ones. A label counts as usable also when the model's descriptor references its package; until now
  only core label files and the model's own did. "Nothing reusable here" is now said only after a
  complete, unfiltered search with known references; otherwise the reply names what was not
  checked. A `model` filter naming another model no longer makes its labels count as your own, and
  the note on unreferenced packages says `BPErrorUnknownLabel` *may* follow (xppbp raised it on an
  EDT but not in X++ code).
- **`modify-property` on an extension no longer reports a correct write as failed.** On a table,
  enum, EDT or form extension the change to the base object is stored as a name/value pair, but the
  check after the write looked for an element of that name, so the reply said "✅ … ❌ Verification:
  … is NOT in the file … Treat this write as failed". It now looks for the pair. The same false
  alarm came, on any object, for a value containing `&`, `<` or a Windows line break.
- **`modify` creates a missing extension of a standard EDT, data entity or menu too.** The base was
  looked up in the configured model only, so `CustGroupId.ContosoExtension` was answered with "File
  not found" and lookup options that could not help, although the same call on a table or form
  extension creates it. The index and the other packages are now asked for every type.
- **`modify` no longer leaves an empty extension behind when there was nothing to edit.** Naming an
  extension that does not exist creates it first, for every operation. `remove-*`, `rename-*`,
  `modify-field`, `modify-index`, `modify-enum-value`, `replace-code`, `move-control` and
  `wrap-controls` only work on what an extension already declares, so they then failed and left an
  empty object in the model and the project. They are now refused before anything is written, with
  the operation that does change a base member where there is one. `add-*`, `modify-property` and
  `replace-all-fields` still create the extension; when the operation then fails without writing
  anything, the empty extension and its project entry are removed again and the reply says so.
- **`create` writes the values inside `properties` lists, and names the ones it cannot.** On
  tables and table extensions these were dropped under a success reply, depending on whether the
  C# bridge or the XML template wrote the file: a relation's `cardinality`,
  `relatedTableCardinality` and `relationshipType` (a table got the defaults instead), an index's
  `enabled`, a field's `stringSize`, `helpText`, `allowEditOnCreate` and, on an extension,
  `allowEdit` and `ignoreEdtRelation`, and `properties.methods` without the bridge. They are
  written now, and an enum value keeps `countryRegionCodes`. Every other key in those lists is
  listed as `NOT written`. A relation value the metamodel does not have, or a constraint without
  `field`/`relatedField`, is refused before anything is written; an unknown `onDelete` used to
  become Restricted. Also in `action="generate"`.
- **`helpText` on an enum value is no longer offered by `create`.** `AxEnumValue` has no such
  property, so the platform dropped it when reading the file. Passing it is answered with a note.
- **A table field that only names its EDT gets the EDT's type without the bridge too.** With the
  bridge unavailable, or in `action="generate"`, `{name, edt: "AmountMST"}` became a string field,
  and a table extension ignored `type` as well. The type now comes from the index, then from the
  EDT's name. An EDT given as `type` is kept as the field's EDT on both routes.
- **`create` no longer turns `"No"` into `Yes`.** A flag inside `properties` given as text
  (`indexes[].allowDuplicates` / `alternateKey`, `fields[].mandatory`, an enum's `isExtensible` /
  `useEnumValue`, a security policy's `enabled` / `constrainedTable`, a report field's
  `disableAutoCreate`) was read as true whenever it was not empty, and the C# bridge refuses text
  for the index and field flags: `allowDuplicates: "No"` was written as
  `<AllowDuplicates>Yes</AllowDuplicates>`, a policy with `enabled: "No"` was written enabled,
  both under a success reply. `"Yes"`/`"No"` now mean what they say with and without the bridge,
  `stringSize` and an enum value may be given as text, and an index accepts
  `indexName`/`indexFields` and `{name}`/`{dataField}` fields. A key field with
  `mandatory: false` stays optional, and the reply says so. A value that cannot be read, an index
  or index field without a name, and `direction: "Desc"` on an index field are refused before
  anything is written, also in `action="generate"`. Check objects you created with text flags.
- **`create` keeps every index value it was given.** On a table extension the bridge dropped
  `includedColumn`, `validTimeStateKey` and `validTimeStateMode` without a word; without the
  bridge the last two were dropped on tables too. A unique index with `alternateKey: false` was
  written as an alternate key; it is now written as asked (2,344 of the 14,515 unique indexes on
  shipped tables are not alternate keys). Without `alternateKey` a unique index on a table still
  becomes one.
- **`add-relation` checks cardinality and relationship type before anything is written.** A valid
  `relationCardinality`, `relatedTableCardinality` or `relationshipType` is written in the
  platform's spelling whatever its case, and any other value is refused with the allowed ones,
  also when the table has not been compiled yet or the table extension does not exist.
  `relationOnDelete`, `validate` or `tags` on a relation that already exists still changes only
  those, and the reply now names the cardinality or type it did not apply.
- **`add-index` writes `indexEnabled` and refuses index values it cannot write.** The parameter
  was documented but never read: `indexEnabled: false` reported success and left an enabled
  index. It now writes `<Enabled>No</Enabled>`. A flag that is neither true/false nor "Yes"/"No"
  (`indexAllowDuplicates: "unique"`) was silently taken as the default, and
  `direction: "Desc"` in `indexFields` was dropped, although index metadata has no sort
  direction. A wrong `indexValidTimeStateMode` was answered with "nothing was written" after the
  index had been added, and the corrected call was then skipped because the index existed. All of
  these are now refused before anything is written. When the index already exists, the reply
  names the properties it did not apply (a different `indexAlternateKey` or
  `indexAllowDuplicates` included) and points to `modify-index`.
- **A build that fails on a missing module reference says how to add it.** For `A reference to
  'Dynamics.AX.<Package>' is required to compile this module`, `build_d365fo_project` and
  `get_knowledge(kind="error")` now give the `add-module-reference` call. The error had no hint,
  so an agent searched for the package, found nothing (packages are not indexed) and took it for
  missing.
- **The stdio server no longer comes up disconnected on the first start after a reboot.**
  Before it could answer `initialize`, Node loaded about 1,400 files: every tool
  implementation (with MSAL), the Azure Storage SDK and express, although the handshake
  needs none of them. That took 2 s warm, but on a cold disk with antivirus scanning each
  file it took 10–35 s, so clients that allow 30 s (Claude Code) marked the server failed
  until it was reconnected by hand. Tool implementations now load on first use and in the
  background right after the handshake, and the Azure Storage SDK and the HTTP-only modules
  load only when they are used. The server now reads about 380 files before it answers
  (0.5 s warm). Nothing to change on your side.
- **`add-entry-point` refuses an `accessLevel` it does not know instead of writing Read-only.**
  The op-spec says nothing but `view`, `read` and `maintain` is accepted, but the writer treated
  every other value (`"full"`, `"edit"`, `"update"`) as `view`: the privilege built clean, passed
  BP and granted only Read under a success reply. The call now returns "accessLevel ... is not
  supported — nothing was written", the same as `create` has always done. `view`, `read` and
  `maintain` behave as before.
- **Tags are no longer written on classes.** `modify-property propertyPath="Tags"` and `create` with
  `properties.tags` / `D365FO_DEFAULT_TAG` put a `<Tags>` element into AxClass XML (classes, class
  extensions, business events), although Visual Studio offers no Tags property on a class and only
  1 of the 66,960 shipped class files carries one. Tags on classes are not part of standard
  development, so the call is now refused ("Tags are not supported on classes") with no file
  change; an empty value still removes a stray element. The op-specs, the setting description and
  the system prompt no longer say Tags works on "any object type".
- **`d365fo_file(action="modify", xmlContent=…)` now returns a clear, actionable error.**
  Previously, passing `xmlContent` on `action="modify"` produced a confusing internal
  error ("Invalid option: expected one of add-method|remove-method|…") with no hint about
  the correct approach. Now the tool immediately returns: *"xmlContent is not supported on
  action='modify'. To rewrite an entire object's XML, use action='create' with overwrite=true."*
- **The Azure DevOps data pipelines extract the models again.** The custom, platform and
  platform-upgrade pipelines passed the packages folder as `PACKAGES_PATH`, which
  `extract-metadata` does not read. It scanned for a packages root that a hosted agent does
  not have, extracted 0 files and still succeeded, and the custom pipeline had already
  deleted the old custom metadata from blob. They now set `D365FO_PACKAGE_PATH`. The custom
  pipeline also had a `//` comment after that variable, which is not valid YAML. If you keep
  your own copy of these files, rename the variable there too, then run the platform and the
  custom pipeline with extraction once to restore the metadata.
- **The custom data pipeline with `customModels: all` extracts every model in the Git source.**
  Without `CUSTOM_MODELS` in the variable group it found custom models only by
  `EXTENSION_PREFIX`; when that did not match either, the run succeeded with 0 files and
  uploaded nothing. `all` now takes the models in `CUSTOM_MODELS`, or the whole Git source
  when the variable is not set, also models outside the prefix. The run fails when no model
  was extracted, whatever the parameter. If the Git source contains models that should not
  be indexed as custom, list yours in `CUSTOM_MODELS`.
- **`get_knowledge(kind="bp-moniker", action="search")` finds monikers by their name.** A
  search for `strFmt` returned nothing although `BPUnusedStrFmtArgument` exists: the
  catalogue has no message for it and search only matched whole words, so `strfmt` never met
  `str` + `fmt`. The query now also matches the moniker name by whole word parts,
  case-insensitively (`strFmt`, `str fmt`, `unused strfmt`), and a query that spells out consecutive name words ranks above scattered word
  matches. `BPUnusedStrFmtArgument` also gets a short description (it accompanies a false
  `BPErrorUnknownLabel` when xppbp cannot read the compiled labels) so a hit explains itself.
- **A clean label compile on platform 10.0.2919 is no longer reported as failed.** labelc of
  that platform never writes `Completed label compilation in … with exit code 0`. It ends with
  `Completed with 0 error(s) and 0 warning(s).` and `Exit code: 0.`, and that report now
  counts. A labelc that prints only its usage text still fails, and so does a summary with
  errors or a non-zero exit code.
- **`get_object_info` finds a not-yet-indexed object in any custom model of the workspace,
  not only the configured one.** On an index miss the class, form, EDT, table, enum, view,
  query and map readers look for the file on disk, but only in one model (the `modelName`
  you pass, else the configured model). In a workspace that develops two models, an object
  written outside the server into the second one answered "not found" until
  `update_symbol_index` ran. Without `modelName` the readers now also try each other custom
  model of the workspace (the models registered as custom and the `CUSTOM_MODELS` names),
  configured model first. A `modelName` you pass is still the only model looked in.
- **Adding a label file to a project no longer picks up the languages of a sibling file.**
  `d365fo_file(action="project", operation="add-object", objectType="label-file")` matched
  descriptors by prefix, so `Foo` also collected `Foo_Bar_<lang>.xml`.
- **`<Tags>` on a data-entity field is written where the platform reads it.** It was placed
  right after `<Name>`, ahead of `<Label>`, `<Mandatory>` and the rest, but the metamodel
  serializes `Name, …, Label, Mandatory, RelationContext, Tags`, then the binding
  (`DataField`, `DataSource`), as shipped entities do. A field that already had a label, or got
  one in the same call, was left with an out-of-order `<Tags>` that the reader skips. Files
  written earlier keep the old position until the element is rewritten.
- **`add-field` on a data-entity extension keeps the file's formatting and indentation.** The
  field is inserted into the file directly (BOM, line endings and every other element
  untouched) before the bridge, which re-serializes the whole extension, is tried; `mandatory`
  is honoured and a field group the extension cannot register the field in is reported.
- **`add-relation` on a table that has not been compiled yet no longer fails with
  "table not found".** When the C# bridge cannot find the target table in compiled
  metadata (e.g. the table was just created in this session and not yet built),
  the tool now falls back to writing the relation directly to the on-disk XML.
  Constraint fields are validated against the table's own `<Fields>` section so a
  typo is still caught. If the XML file is also not found, the error now says
  "Table 'X' has not been compiled yet — build the model first, then add the
  relation" instead of repeating the raw bridge exception.
- **`d365fo-mcp update` rebuilds the C# bridge on a UDE install.** On a UDE there is no
  `AosService\PackagesLocalDirectory\bin` for the bridge project to auto-detect, and `update`
  ran `dotnet build` without `-p:D365BinPath`, so the build failed with ~85 `CS0234` /
  `CS0246` errors. `update` now passes the `bin` folder of the first target configured as
  `environment.type = ude` (the FrameworkDirectory of its pinned, else newest, XPP config),
  and the "Rebuild later with" command printed by `update` and `doctor` carries it too.
  Traditional installs, and machines that only happen to have UDE installed, keep the
  project's own detection.
- **`add-data-source` on a form extension is refused when the base form takes its data
  sources from a query.** On a base form with `<DataSourceQuery>` (every list page, e.g.
  `EcoResProductListPage`), the form data source written into the extension built, and the
  form failed when it opened: "The required QueryBuildDataSource was not found in the
  associated query of FormDataSource …". The call reported success, and the data source had
  to be removed in Visual Studio. The server now reads the base form first (from any
  package folder, so also without a symbol index) and refuses (`isError`, no file, backup
  or project change). The message names the query and says the
  data source belongs in a query extension of it (`AxQuerySimpleExtension`,
  `Parent` = the query data source to join to, `JoinMode` and `Enabled` set there). The
  extension's controls bind to it by name, and form code can change its links or enable or
  disable it at runtime. In `operations[]` of a `modify` or a `create`, the whole call is
  refused before anything runs, so no operation ahead of it and no new extension are left
  behind. When the base form cannot be read, the data source is written as before, with a
  warning that the check did not run; `baseFormName` names the form when the extension's
  name does not start with it. None of the 74 Microsoft extensions of such forms in 10.0.2645
  adds a form data source.
- **The knowledge base no longer says shipped tables never use included columns.** The
  `bp-rules` topic claimed "IncludedColumns on an index has ZERO occurrences in the 18,377
  shipped tables" and steered agents away from covering indexes. The census looked for an
  element that does not exist: the property is `IncludedColumn`, on each index field. In the
  10.0.2645 packages it is set on 1,912 fields in 971 indexes of 643 tables. The rule now
  gives those numbers and how to write it.
- **`generate_object(mode="find-methods")` no longer fails on a table read through the C#
  bridge.** The bridge sends each index field as `{dataField, includedColumn}`, and the key
  detection treated those objects as field names: without `keyFields` it threw
  `fieldName.toLowerCase is not a function`. It now uses the index's key fields and leaves
  its included columns out of `find()` and `exists()`.
- **A privilege that grants a menu item through a differently named entry point reference is
  found again.** The index stored a privilege's entry point under the reference's own `Name`
  instead of its `ObjectName`, the menu item or service it grants. In shipped code about one
  reference in ten differs (3,135 of 30,498, for example `CustFreeInvoiceCustRecurrencePost`
  grants `CustRecurrInvoicePostServiceOperation` through a reference named
  `CustRecurrenceInvoicePost`), so `security_info(mode="coverage")`, the security chain of a
  menu item in `get_object_info` and the security column of the change-set wiring check
  missed those grants. Both the full build and `update_symbol_index` now store `ObjectName`
  (`Name` only when it is missing), and the lookups ignore case, since `ObjectName` is not
  always spelled like the menu item. Rebuild the index (`npm run build-database`, no
  re-extract needed) to correct existing rows. Until then those grants stay missing.
- **The validation pattern in the knowledge no longer stops at the first failing check.**
  `error-handling` taught `ret = ret && checkFailed(...)` as the way to "accumulate all
  errors", and its `validateWrite` example used `ret = ret && cond ? true : checkFailed(...)`.
  `&&` short-circuits, so after the first failure the later checks never ran, and `?:` binds
  looser than `&&`, so the example posted the wrong message whenever an earlier check had
  failed. The rule and the example now use one `if (...) { ret = checkFailed(...); }` block per
  check. Several contradictions between topics are also resolved, with compiler and runtime
  evidence from 2026-12-12 (xppc 7.0.8358.21, platform 10.0.2919.42, probe file
  `scripts/oracles/probes/xpp-reference-2026-12.ts`): `anytype` can be reassigned another
  type at run time (`xpp-data-types` said both); set-based statements fall back to row by row
  and call the overrides, and the `skip*` flags are ignored once they fall back (`set-based`);
  `temp-tables` drops the AX 2012 client tier and says InMemory set-based statements run row
  by row; handlers added with `+= eventhandler(...)` may be instance methods while
  attribute-bound ones must be static (`event-handlers`, code review prompt); several
  attributes on a method go in one bracket, on a class separate lines also compile
  (`attributes-authoring`); `order by` comes before the `where` of each select or join clause,
  a function call in `where` compiles (now a preference, not a rule) and
  `executeQueryWithParameters` is named for direct SQL only (`select-statement`). The system
  prompt now says to avoid `forceLiterals` (SEL002 warns) instead of calling it forbidden,
  and allows `next` inside try/catch/finally; the code review prompt no longer reads as
  calling `next` twice. `operators-precedence`, `reserved-words` and `switch-loops` note what
  the refreshed language reference (2026-12-09) now agrees with, and `%`/`%=`, `x = y++`,
  `while select` with a local in the where, `sum` over no rows, catch inside tts, `retry` and
  `conPeek(c, 0)` carry their evidence.
- **OP001 reads the whole condition, not one line.** `checkMixedBooleanOperators` read
  each line on its own, so `|| (b && c` with its `)` on the next line looked
  unparenthesised, and a real `a ||` / `&& c` mix split over two lines went unseen. It now
  scans the masked source with a parenthesis stack: an operator groups only with
  operators of the same parenthesis, up to a `,`, `?`, `:` at that level, a statement
  edge, a select clause edge (`where`, `join`, `order by`, `group by`, `index`) or a macro.
  The finding sits on the line of the `||`. Over the shipped code: 252 findings before,
  284 after. 217 of the old ones were parenthesised groups that span lines and are gone.
  249 new ones are real mixes whose `&&` sits on a later line.
- **SET001 leaves temp buffers and the Query methods alone.** Emptying a temp table with
  `delete_from tmp;` is the normal way to reset it, and `Query::delete_from(q)` /
  `Query::update_recordset(map, q)` are method calls, not statements. A buffer counts as
  temp when the code declares it with a type whose name says Tmp or Temp, or calls
  `setTmp()`, `setTempDB()` or `linkPhysicalTableInstance()` on it. When the code does
  not declare it (a form data source, a class member), its own name decides. Over the
  shipped code: 2,227 findings before, 842 after, the rest being whole-table updates and
  deletes of regular tables (caches, parameters, upgrade scripts).
- **The `verify_d365fo_project` wiring check (`objects: ["git:<ref>"]`) now asks for a
  database sync when a table, view, data entity, EDT or enum was deleted.** The check reused
  `run_bp_check`'s diff, which leaves deleted files out because there is nothing to open, so
  a change set that only dropped a table said "Database sync: not needed" (or "Nothing to
  check"), and the stale table stayed in the database after a deploy that skipped the sync.
  Deletions are now read from git as paths, and a deleted object of one of those types is
  listed in the sync line as `<Name> (deleted)`. Deleted objects get no row in the table.
  `run_bp_check` is unchanged.
- **SEL002 and the select-statement knowledge say that placeholders are the default for joins too.**
  They said "the default for non-join selects". `getSQLStatement()` on a join shows `?` for the values
  unless `forceLiterals` is given. The transaction topic now quotes the run-time error of the ttsLevel
  check.
- **`validate_code` no longer hangs on some ordinary classes.** The rule that reads attribute
  arguments tried every way to split a bracket spanning several lines. Two shipped classes of
  9 kB took 66 and 88 seconds, and the server answered nothing else meanwhile; now about
  50 milliseconds. The findings are the same: compared over 20,000 shipped files. Writes
  that check their X++ first were held up in the same way.

### Security
- **Two dependencies with published vulnerabilities are updated.** `cross-spawn` 7.0.6 → 7.1.2
  (GHSA-m6qr-m48x-3xhh and GHSA-w3gc-668g-rf8f, command and argument injection on Windows; it
  comes with `@modelcontextprotocol/sdk`) and `fast-xml-parser` 5.12.0 → 5.12.1
  (GHSA-7cfw-w2rf-f3jc, denial of service; it comes with `@azure/storage-blob`). `npm audit`
  reports nothing now.

### Dependencies
- **Lockfile refreshed with `npm update`.** Runtime: `@modelcontextprotocol/sdk` 1.32.3,
  `@azure/msal-node` 7.2.4, `express-rate-limit` 8.7.6, plus transitive updates. Dev:
  `@biomejs/biome` 2.6.11, `@types/node` 26.6.12, `tsx` 4.23.16, `vitest` and
  `@vitest/coverage-v8` 5.1.2. The ranges in `package.json` are unchanged.

## [1.27.1] — 2026-12-04

### Changed
- **The tool list is 369 characters shorter.** Parameter descriptions no longer repeat what their
  type or the tool's own description says. No parameter changed.
- **The form pattern you ask for is the one written, or the create is refused.** With the
  C# bridge connected, `d365fo_file` form create ignored `pattern` and wrote a form with no
  design; without it, patterns lacking a template (`DropDialog`, `Wizard`, `TaskParentChild`,
  the lookup, workspace and details variants and others) came out as `SimpleList` or a
  sibling. A create that describes a design (`pattern`, `formTemplate`, `gridFields`,
  `sections`, `linesDataSource`, `dataGroup`) is now written by the server itself, from the
  same template or catalog expansion as a scaffold; `Workspace` therefore means the tabbed
  workspace and `Lookup` the grid-only lookup on both. `label` sets the caption, and
  properties the pattern has no place for are listed as not applied (a workspace's
  `sections` among them: the template that read them did not compile). An unknown pattern
  name, `Custom` and `HubPartChart` (its output does not compile) are refused on create and
  scaffold alike, and `DetailsTransaction` / `TaskParentChild` creates need
  `linesDataSource`.
- **A form scaffolded or created without a data source finds its table, or is refused.**
  The form's own name was written as the table, so a name with no such table failed only at
  build, and a scaffold had no field columns even when it existed. The table is now looked
  up by the form's name: the same name, then without a suffix such as `ListPage` or with
  `Table`, then with words abbreviated (`CustInvoiceJournal` finds `CustInvoiceJour`;
  `Trans` is read only as Transaction, never Transfer). The reply names the table taken. When none or several fit, nothing is written: pass
  `dataSource`. This covers form create too, where the C# bridge used to write such a form
  with no data source at all; `dataSourceTable` or `table` now reaches the bridge as well.
  `Dialog` and `TableOfContents` forms still need no table, and neither does a pattern the
  catalog marks as having none (other dialogs, `Wizard`, workspaces). A bare form create
  counts as SimpleList: for a form with no table pass `pattern: "Dialog"` or `xmlContent`.

### Fixed
- **A form created with `sourceCode` keeps its X++.** `d365fo_file` form create dropped it,
  with and without the C# bridge, and reported success with an empty form class. The class
  declaration and its methods are now written into the form (by the server, not the bridge),
  and the class takes the form's final name and gets `[Form]` if it lacks it. Source that does not start with the class
  declaration, or cannot be split, is refused before anything is written; beside
  `xmlContent` it is reported as not applied.
- **Forms from the Dialog, ListPage and Lookup patterns build with date, number and enum
  fields.** Their templates wrote every field as a String control, so xppc failed with
  "Data type mismatch"; each control now follows the field's type. A DetailsTransaction title, which
  the pattern fixes to a String control, is left unbound when its field is not a string.
- **The Lookup method stubs compile.** With `includeMethodStubs=true`, `executeQuery` was
  written as a form method, where `super()` is not allowed; it is now a method of the data
  source.
- **Query and view `fields` given as plain strings are written correctly.** A query (also
  its `ranges`) or view created with `fields: ["AccountNum"]` got `<Name>undefined</Name>`.
  A string is now read as the field name, and an entry that names no field is refused.

## [1.27.0] — 2026-12-04

### Added
- **`d365fo_file` `add-relation` / `remove-relation` now work on a data entity.** On
  `objectType="data-entity"` they failed with "Table or table-extension '<Entity>' not found",
  so a relation (for example the Composition that lets OData `$expand` a parent's lines) had to
  be written into the entity XML by hand. They now write and remove an
  `AxDataEntityViewRelation` in the entity's `<Relations>`, in the element order shipped
  entities use, replacing `<Relations />` when empty. `relatedTable` is the related entity,
  `relationConstraints` are required and checked against the fields of both entities, the
  related entity must exist, `relationshipType` is Association | Composition | Aggregation |
  Link | Specialization | ForeignKey (the last writes the ForeignKey-typed element), and the
  new entity-only parameters are `role`, `relatedEntityRole`, `useDefaultRoleNames` and
  `validate`. The related side takes `relatedTableCardinality` ZeroOne or ExactlyOne only, as the
  platform metadata does, and a `relationOnDelete` passed anyway is reported as not applied.
  The same definition twice is a no-op; a different one under an existing name is
  refused. For an OData parent with expandable lines put the Composition on the CHILD entity
  and set `role` to the collection navigation property name on the parent
  (`get_knowledge kind="op-spec" topic="add-relation"` says so). `tags` / `tagsMode` and the default tag work as on a
  table: `<Tags>` is written on the relation and on each constraint it creates, in the
  element order the platform serialises (after `Role`, before `UseDefaultRoleNames`; right
  after `Name` in a constraint). Re-adding a relation that differs only in its tags is a
  no-op that leaves the existing tags alone.
- **You can now find which menu or menu extension holds a menu item, and under which
  submenu.** A menu item placed by a model's menu extension was invisible: `find_references`
  with `targetType="menu-item"` returned 0 (the xref database does not record a menu
  element's `<MenuItemName>`), and nothing else answered "where is this item placed?".
  `find_references` for a `menu-item` and `get_object_info(objectType="menu-item")` now add
  a "Placed in menus" section, read from the AxMenu and AxMenuExtension files of every
  package folder: per hit the menu or extension, its model, the extended menu, how the item
  is named (an element, a submenu that opens it, or the menu itself), the item type and the
  full parent path (`Setup › Rent`, resolved through the base menu and its extensions) or
  "top level". A path whose base menu was not read is marked partial. The same file
  reached under two package roots counts once, and the files are read once per few seconds
  (a write to a menu clears that). On a server that has the index rows of some extensions
  but not their files, those are listed as not read; a server with no menu files says so
  instead of answering "placed nowhere". A "not found" result gets the section only when a
  menu does hold the name.
- **`get_object_info(objectType="menu-extension", name="*", options={"modelName":"<model>"})`
  lists the menu extensions a model holds.** Before, extensions were reachable only through
  their base menu's name. Pass a base menu name instead of `*` to limit it to that menu.
  `modelName` with a full extension name (`Base.Suffix`) still shows that extension's
  entries; `name="*"` without `modelName` says it needs one.
- **`search` takes `types` (array) and `type="menu-extension"`.** The filter is a single
  `type`; a `types` array was dropped without a word, so the filter was ignored and every
  type came back. One entry now narrows like `type`, several run one search per type, and
  an explicit `type` counts as one of them. In batch mode `types` is the default type
  filter, with `scope="extensions"` it takes one type, and a `types` that is not a list of
  known type names is refused, in every mode, instead of dropped. `menu-extension` (also in a batch query's `type`)
  is answered from the index only, never from an unfiltered bridge search.
- **`d365fo_file(action="project")` has an `add-to-solution` operation that puts an existing
  project back into a solution.** `create` refuses a project whose .rnrproj already exists, so
  an entry lost from the .sln (for example in a merge conflict on a shared solution) could only
  be restored by editing the .sln by hand. `add-to-solution` reads `<ProjectGuid>` from the
  .rnrproj and adds just the `Project` block, its configuration lines and any `dependsOn`
  dependencies, in the format `create` writes; the .rnrproj and every other .sln line stay as
  they are, with line endings and BOM kept. Parameters: `projectPath` or `projectName`
  (+ `projectsRoot` / `modelName`), `solutionMode` (auto | shared | per-project), `solutionFile`,
  `dependsOn`, `displayName`. A project the .sln already lists is reported as a no-op; a GUID
  or path the .sln holds for a different project is refused. The "already exists" refusal of
  `create` now names this operation. See `get_knowledge(kind="op-spec", topic="project")`.
- **A company word for labels: `naming.labelPrefix` (`EXTENSION_LABEL_PREFIX`).** A new
  privilege or data entity got a label like "CON Rental journal maintain" or plain
  "Equipment rental": the object-prefix code, or nothing, so users could not tell it from
  a standard one in the security UI or entity list. Set the word your company wants
  ("Contoso") and `get_workspace_info` states it, and `d365fo_file` create of a security
  privilege, duty, role or data entity warns when its label does not start with it. Advisory
  only: no label is ever rewritten, and every other object type is left alone. Empty (the
  default) = no advice, no warning, as before.
- **`d365fo_file modify add-control` can create a tab page, with its group and bound field in
  the same call.** `controlType="TabPage"` (parent: a Tab control of the base form or of the
  extension) writes what Visual Studio saves: an `AxFormExtensionControl` around an
  `AxFormTabPageControl` (`Pattern` `FieldsFieldGroups`, `PatternVersion` `1.1` unless
  `controlPattern` / `controlPatternVersion` say otherwise; `controlPattern="none"` writes no
  pattern). New `controlChildren` (form-extension only) takes entries with the same
  `control*` keys, nested to any depth up to 6, so a tab page holding a group holding the
  bound field is one call; the same structure can be built in one `operations[]` batch, the
  parent first. A Tab holds only TabPages and a TabPage goes only into a Tab; both are
  refused with the fix named, against the base form and against the extension's own
  controls. Control names that are the designer's numbering (`FormTabPageControl1`) are
  flagged, and every name in one call must be unique.
- **The wrapper name of a control in a form extension is now meaningful and stable.**
  `add-control` wrote `FormExtensionControl<random>`; it now writes `<controlName>Extension`
  (numbered, `…Extension2`, only when the file already has that wrapper), so the same call
  produces the same XML. Shipped extensions use both random and hand-chosen wrapper names, and
  the deserializer only needs the name to be unique. Existing wrappers are not touched.
- **New `rename-control` operation (form-extension).** Renames a control the extension
  defines (`controlName` to `newControlName`): its `<Name>`, its wrapper name when that is the
  generated kind (a hand-chosen wrapper is kept and reported), and every `<Parent>` and
  `<PreviousSibling>` in the same extension that points at it. Other occurrences of the old
  name left in the extension file are counted and reported, not rewritten; `AutoDeclaration=Yes`
  is called out. X++ in other objects (an `[ExtensionOf(formStr(...))]` class using
  `formControlStr(Form, OldName)` or `element.OldName`) is not searched: the result says so,
  and the developer checks it with `find_references`. Idempotent. A new name the base form
  already uses is refused, and `add-control` (with `controlChildren`) refuses such names too. `modify-property` on a control `Name` used to answer "use the
  operation built for it (rename, ...)" although none existed; it now names `rename-control`
  (or, on a plain form, remove-control then add-control). Both new operations count towards
  the 50 published `modify` operations.
- **New `remove-field-from-field-group` operation (table, table-extension).** The undo of
  `add-field-to-field-group` for one field. It works on a group the extension owns and on a
  `<FieldGroupExtensions>` entry that extends a BASE-table group (which `remove-field-group`
  rightly refuses). Removing the last field of an extension entry deletes the entry, and an
  emptied `<FieldGroupExtensions>` collapses to `<FieldGroupExtensions />`; an emptied own group
  stays. A field that is not in the group is reported and nothing is written.
- **`run_bp_check` can list the findings it already reported (`showKnown=true`).** With a
  baseline, only new findings were listed and the known ones were a count. `showKnown=true`
  lists them as well, each
  with its `dynamics://` path and message. A rule xppbp prints only as a tally
  (`BPIndentationError: 1`) now gets the element path from any output line that names the rule
  and a `dynamics://` URI; when there is none the line says "N occurrence(s) — xppbp printed no
  element path" instead of a bare `(1)`. A tally-only finding that is now resolved to paths
  has a new baseline key, so it can show once as new after the upgrade.
- **`generate_object(mode="scaffold", objectType="form")` builds a parent/child list form from
  two tables.** `formPattern="TaskParentChild"` with `dataSource` (parent table) and the new
  `childDataSource` (child table; alias of `linesTable`) creates both data sources, the child
  joined to the parent (`JoinSource`, no `LinkType`, `InsertIfEmpty No`, link from the table
  relation, as shipped TaskParentChild forms do), binds the first grid to the parent and the second to the child, one column per
  field (up to 30; `RecId`, `RecVersion`, `DataAreaId`, `Partition` and `TableId` skipped) and
  puts the splitter between them. Before, the child grid was bound to the parent table and no
  child data source existed, so a read-only two-grid form took about 40 further operations;
  `cloneFrom` could not help because it needs shared field names. New optional parameters:
  `readOnly=true` (AllowCreate/AllowEdit/AllowDelete No on every data source),
  `parentCaption` / `childCaption` (label ids for the two tab pages; default each table's own
  label), `sortField` with `sortDescending` and `callerRangeField` (the form's `init()` sorts
  by it, and ranges the parent on the record the form was opened from; `CreatedDateTime` and
  the other system fields are accepted when the table has them) and `childJoinField` (checked
  against the child table). Both data sources list the fields their grid binds, as the form
  designer writes them. The result matches a reference form checked in the browser
  (`tests/fixtures/scaffold/ParentChildReadOnly.xml`). The reply warns when the child table has
  no relation to the parent, because the link is built from that relation. No quick
  filter is generated.
- **Scaffolded grid columns are named after their grid.** Pattern scaffolds that go through the
  catalog expander (`TaskParentChild`, and the other patterns without a hand-written template)
  name the field controls as the designer does: `Grid_<Field>` for the first grid and
  `<GridName>_<Field>` (`Grid2_<Field>`) for a further one. The columns sit directly in the grid, as
  on most shipped forms; the hand-written templates (SimpleList, DetailsTransaction, ...) are unchanged.
- **Grid string columns on a tall EDT are set to one line.** A String column bound to an EDT
  with a `DisplayHeight` above 1 (a street, a free-text field) renders multi-line, and one such
  column makes every row of its grid tall. The scaffold, and `add-control` when the parent is
  (or is inside) a Grid, now write `DisplayHeight=1` and `DisplayHeightMode=Fixed` on such a
  column. The height is read from the EDT XML along the `Extends` chain (the nearest EDT that
  states one decides), and the result text names the controls changed.
- **`build_d365fo_project` can refresh the cross-reference database with `xref: true`.**
  No build refilled the database `find_references` reads, so after a platform update left
  it empty, or after code changed, `find_references` could answer "no callers" for code that
  has them, until someone built with cross-references in Visual Studio. With `xref: true`, a
  successful compile is followed by an `xppc -xrefonly` pass over the whole model. It writes
  to the database `find_references` reads: `D365FO_XREF_DB_SERVER` / `D365FO_XREF_DB_NAME`
  when set, else the UDE XPP config, else xppc's own default (the local `DYNAMICSXREFDB`).
  The pass runs only after a successful compile, and a failure there is a warning: the
  build stays green, and the result names the target database and xppc's last output lines.
  It adds time (measured on one model: a 27 s compile, then a 61 s cross-reference pass),
  which is why it is opt-in. While it runs, progress says so, and a waiting call keeps
  waiting for as long as the pass's xppc is alive. A `D365FO_XREF_SQLITE_PATH` export is
  not updated by it. The compile itself is unchanged.

### Changed
- **A wrong menu-extension name now suggests the right ones.** `get_object_info` for a
  `menu-extension` that does not exist, and the `include="xml"` "no file on disk" error,
  list the extensions that do exist for the same base menu (name and model), or those with
  the typed text in the name, instead of ending at "not in the index". The list leaves out
  the extension you asked for, and is left off when the error already names the model that
  holds it.
- **The eval loop runs a dozen task types instead of about 130 example cases.** A full
  round took days: every case needed its own agent run and full build, and was compared
  with a captured XML copy that broke on harmless differences. A task now covers a family
  of work and passes on a full build, the best-practice check, structural assertions and,
  where behaviour matters, SysTests. `npm run eval -- list | clean | check | report`
  replaces the `eval:score`, `eval:clusters`, `eval:report`, `eval:knowledge`,
  `eval:fixtures`, `eval:flakes`, `eval:mine` and `eval:brief` scripts. Each run records the
  agent host and model, `report` shows them side by side, and tool calls are counted from
  the session log where it can be read. Besides Claude Code there are GitHub Copilot agent
  and skill files, not yet run there. Nothing changes for users of the server; contributors
  read `eval/README.md`.

### Removed
- **The coverage matrix and the README coverage badges are gone,** together with the
  `eval:coverage` script and its CI step. They counted a topic as proven when an example
  case with a captured copy existed, and those cases no longer do. The old cases, copies,
  fixtures and run records were deleted from the repository; they remain in git history.

### Fixed
- **`modify-property` now sets `Label` and `Description` on security privileges, duties and
  roles.** Only `Tags` was served on security objects; any other property was refused, so a
  label or description change meant hand-editing the XML. Both are now written in the
  serializer's order (`Name`, `Description`, `Label`, `Tags`, then the collections), are
  idempotent, and an empty value removes the element. Plain text is turned into an
  `@LabelFile:Id` (reused or created), as on create; with `autoCorrect=false`, or in a model
  with no label file, it is written as given and the reply warns of `BPErrorLabelIsText`. Extensions
  (`security-duty-extension`, `security-role-extension`) carry neither property and still
  take `Tags` only; any other property is refused with a message naming the supported ones.
- **`add-method` adds a new `DataSource.Field.method` on a form again.** The in-place owner
  edit refused every name with three parts ("change a field method with replace-code"), though
  `replace-code` cannot add a method that does not exist. Three-part names now go on to the
  bridge as before; two-part names (`DataSource.method`, `Control.method`) are still updated in place.
- **Scaffold `sortField` / `callerRangeField` no longer delete the wrong `init`.** The form-level
  `init()` is now found in the form's own `<Methods>` only, never a data source's `init`, and an
  existing `init()` with real code (no TODO marker) is kept with a warning instead of replaced.
  `callerRangeField` also warns when the field is not Int64, and a plain-text `parentCaption` /
  `childCaption` (not a label id) is reported instead of silently dropped.
- **`readOnly` scaffolds set `AllowEdit` / `AllowCreate` / `AllowDelete` on the data source
  itself.** A same-named property inside a field under `<Fields>` made the data source look
  done; indentation now follows the file.
- **Added grid columns get the DisplayHeight fix when the data source is not named after its
  table**, and when their group sits in a base grid through the extension's `<Parent>` link.
- **`modify-property` warns when `NoOfDecimals` is set to `0`.** Shipped forms never write 0
  (they use -1 or 1 and up), and the platform may drop it on the next save.
- **`modify-property` refuses a value outside an enum property's value set.** It accepted
  `DisplayHeightMode=Exact`, reported success, and the build then failed with "Invalid enum
  value ... cannot be deserialized" and no object location. `DisplayHeightMode` and
  `DisplayLengthMode` (type `FormAutoMode`, read from the platform metadata assembly: `Auto`,
  `Fixed`) are now checked on a control of the form, of an extension, and on a base-form
  control modified from an extension; the refusal lists the allowed values. Only properties
  whose set was read from the assembly are checked (`src/validation/formControlEnumValues.ts`);
  the other enum properties are written as before.
- **`remove-method` removes a data source or control method of a form, and `add-method` updates
  one that exists.** `remove-method` with `methodName="LineDs.init"` answered "not found"
  because the bridge only looks at the form class, and `add-method` on an existing
  `LineDs.init` answered "already exists". Both are now done on the form XML: the removal
  keeps an empty `<Methods />` for a data source and removes the holder of a control whose last
  override goes; the add replaces the source in place. A data source field method
  (`DS.Field.method`) is refused by `remove-method` with a pointer to `replace-code`;
  `add-method` still sends a new one to the bridge.
- **`add-control` picked a control type that failed the build for a field on a Real-based
  EDT.** The EDT chain cannot tell a root Real or Date EDT from a String one (the index stores
  no primitive for it), so the type fell back to String and the build said "Data type
  mismatch". The type now comes first from the field's own type in the table XML (Real, Date,
  Int64, Integer, DateTime, Time, Guid), so no explicit `controlType` is needed. Strings and
  enums are resolved as before. The scaffold already read the table XML and is unchanged.
- **`rename-control` and `add-control` refuse a control name the base form already uses.** A
  form-extension write of such a name (also inside `controlChildren`) built fine until the
  compile reported a duplicate name. The check also runs when `controlType` is left out, so a
  field aimed straight at a base Tab is refused too. `rename-control` now says that X++ in
  other objects (`formControlStr`, `element.<name>`) is not searched or changed, instead of
  implying it was counted.
- **The "N of M forms checked" count of the field-group render note was wrong for a form that
  binds the table through several data sources** (it could read "2 of 1"), and the limit of 15
  counted data sources, not forms. Forms are counted and opened once each.
- **Paths recovered for a tally-only BP finding no longer take the lines of a longer rule
  that contains its name** (`BPDeprecatedClass` against `BPDeprecatedClassMethod`), and several
  findings of one rule on one element are all kept.
- **`add-control` no longer mistakes a group that is merely named like a field group for one that
  renders it.** The guard reads the parent's `<DataGroup>` element in the base form XML (or an
  ancestor's, which generates the parent's children too) and nothing else, and it takes the
  effective data source from the nearest ancestor. A new control bound to a different data
  source than the field group resolves against is no longer refused. The check on the
  `add-field-to-field-group` side now shares that reader and looks at up to 15 of the forms
  bound to the table, the form named after the table first, instead of the first three, so the
  two checks can no longer contradict each other ("renders field group" on one side, "No form
  checked renders it" on the other). Its note says how many of the table's forms were checked.
- **`add-field-to-field-group` on a base-table group says in one sentence when no checked form
  renders it**, so the field is not assumed to reach any form by itself.
- **`add-method` on a form writes data-source and control methods at the indentation Visual
  Studio uses.** Form methods were all written at 4 spaces; the designer writes form-level
  methods at 4, data-source and control methods at 8 and data-source-field methods at 12, doc
  comment, signature and braces on that level (measured over the methods of 11,460 shipped
  forms). The form-pattern method stubs for data sources get the same depth. A data-source
  method written before this fix still reads as a `BPIndentationError` until it is re-added.
- **`get_object_info(objectType="service")` now reports the backing class, operations and
  service group of a service created or edited in this session.** The incremental index
  (`update_symbol_index`, and the index step of create/modify) wrote a bare symbol for an
  AxService or AxServiceGroup and never filled the operation and group-membership tables,
  so the reader showed no class, no operations and no group until a full rebuild. The
  incremental path now fills them as the full build does, and removes them when the file
  is deleted.
- **`remove-index` no longer leaves the table naming the index it removed.** Removing the
  index a table used as `PrimaryIndex`, `ClusteredIndex` or `ReplacementKey` (for example
  the RecId-only key a scaffolded TempDB table carries) left that property pointing at an
  index that no longer exists, and the build or best-practice check then failed. The
  operation now removes those references and says so in its reply. The platform default
  (no property) applies until you set a new one.
- **A KPI created with `d365fo_file(action="create", objectType="kpi")` now loads.** The
  template wrote scalar `<Measure>`, `<MeasureDimension>`, `<Goal>0</Goal>`, `<GoalType>`
  and `<Trend>` under a Metadata.V6 namespace, none of which exist on AxKPI, so xppc could
  not deserialize the file while the reply said success. It now writes the shipped shape (no
  default namespace; HelpText, Label, Measurement, RefreshFrequency, ScoringPattern,
  ShowStatus, then `<Goal>`, `<Value>` with Measure and MeasureGroup). Properties are
  `label`, `helpText`, `measurement`, `measure`, `measureGroup`, `goalValue`,
  `scoringPattern`, `refreshFrequency`, `showStatus`, `configurationKey`; any other key is
  listed in the reply as not written, a missing value is no longer replaced by a `@TODO:`
  label, and `get_knowledge(kind="op-spec", topic="kpi")` documents them.
- **A table or enum created with no `label` no longer gets its own name as the label.**
  `d365fo_file(action="create")` wrote `<Label>ContosoRentHeader</Label>` (a literal where a
  label id belongs), and every enum-typed field and form control inherited the enum's text:
  one create of a table, a line table and an enum drew six `BPErrorLabelIsText` on the first
  build, with no warning in the create reply. Omitting the label would only trade that for
  `BPErrorLabelNotDefined`, so create now derives text from the name ("Contoso rent header";
  the model's object prefix is dropped when the name starts with it, so `ConRentHeader` with
  prefix `Con` gives "Rent header"), reuses an existing label with that exact text or creates one in the model's label file (the
  same step raw label text already takes), and says so in the reply. Without a label file no
  `<Label>` is written and the reply says so. Replace the derived text with a real label
  using `modify-property` `Label`. `generate_object` scaffolds of tables are unchanged.
- **A table's own relation on a field whose EDT has a relation no longer leaves
  `BPErrorEDTNotMigrated` / `BPUpgradeMetadataEDTRelation`.** A table created with an explicit
  relation (for example `CustAccount` to `CustTable`) kept the EDT's relation next to it. Create
  now writes `IgnoreEDTRelation=Yes` on such fields, and `add-relation` on a table does the
  same for the fields the new relation constrains, naming them in the reply. The bridge's
  smart-table scaffold (`generate_object`, mode `scaffold`) does not.
- **A `DetailsTransaction` scaffold no longer binds its "Line details" tab page to the lines
  data source** (`BPCheckPassiveJoinUse`: a tab page with its own data source must use a passive
  join). The lines data source stays `Delayed`: `Passive` would stop the lines from
  requerying when the header record changes. Shipped DetailsTransaction forms leave that tab
  page unbound in 27 of 43 cases and never write `Delayed` explicitly.
- **Creating a Display menu item for a form of the same model now says how to clear
  `BPErrorTableMissingFormRef`.** When the form's first data source table is in the model and
  has no `FormRef`, the reply names the `modify-property` call to set it; nothing is written
  into the table.
- **A `DetailsTransaction` form scaffold no longer writes its lines data source on a table
  it made up.** Without `linesTable` the template took the header's name, dropped a trailing
  `Table` and added `Line`: over `ContosoRentHeader` that was `ContosoRentHeaderLine`, a table
  that does not exist, with an empty lines grid. The reply said "task is COMPLETE" and
  "DataSources: 1" about a form with two, and the build failed on the missing table.
  `linesTable` and `linesDataSource` were accepted but missing from the
  `scaffold:form` op-spec, so a caller using the documented parameters could not pass them.
  Both are listed now. Without `linesTable`, the table with a relation to the header is used
  when exactly one has (several: the one named like the header's lines, e.g. `SalesLine` for
  `SalesTable`), and the reply says which; with none, or several to choose from, the call is
  refused with the candidates and writes nothing. The data source count is read from the
  written document, the reply no longer says "task is COMPLETE" when a data source's table
  is missing, and the header title control binds to the table's `TitleField1` instead of the
  alphabetically first field. Not covered: `d365fo_file(action="create", objectType="form")`
  with `pattern: "DetailsTransaction"` and no `linesDataSource` still makes up the lines table
  the same way; pass `linesDataSource` there.
- **`add-delete-action` no longer writes a delete action that makes the table fail to
  build.** A delete action that names a relation (`deleteActionRelation`, the way to avoid
  `BPUpgradeMetadataDeleteAction`) is rejected by the compiler when that relation also has
  an `OnDelete`, and the create default gives every relation `OnDelete=Restricted`
  (probed: Restricted, Cascade and CascadeRestricted fail, `None` or no `OnDelete` build and
  pass the best-practice check). The write was reported as done and the build failed one
  step later. The call now reads the relation on the related table and, when it carries an
  `OnDelete`, is refused with nothing written and the call that clears it
  (`add-relation` with `relationOnDelete:"None"`); if the table cannot be read, the reply
  says the relation was not checked. The op-spec states the rule. The create reply that
  lists a delete action it removed no longer says "OnDelete=Restricted" for a relation
  created with `onDelete:"Cascade"`; it names the value the relation holds.
- **`add-control` no longer refuses a field that is outside the parent's field group.**
  Under a base-form container with `<DataGroup>` (the `Grid` of `CustGroup`, for example)
  every bound control was refused without reading the group, and the suggested removal of
  the field from that group could not be followed. Only a field the group lists, in the
  table or in a table extension, has a generated control there, and only that is refused
  now. Other fields are written, with a note not to add them to the group as well. The call
  is still refused when the membership cannot be read, and the refusal says which of the two
  it is.
- **A field typed `NoYes` no longer gets a new, empty enum of its own.** `NoYes` and the
  other enums the X++ runtime defines have no AOT file, so the symbol index never lists
  them. The step that creates missing field types took `fieldEnumType="NoYes"` for a missing
  enum, created an empty model enum (`NoYes` with the model prefix), bound the field to it
  and moved the field's label onto it. Such a name is now used as written and the field
  keeps its label. A kernel enum named as the EDT (`edt`, or `fieldType` on `add-field`)
  was created as a model EDT the same way; the field is now written as an enum field and
  the reply says so. If an earlier call created such a type, point the field at the kernel
  enum with `modify-field` and delete the model object.
- **`d365fo_file(action="create", objectType="tile")` writes a tile that builds.** It
  answered with success, but the file used the `Metadata.V6` namespace, `<TileType>` instead
  of `<Type>` and a refresh frequency of `600`, so the compiler could not load it. It also
  read `menuItem` rather than `menuItemName`, always wrote `Size=Wide`, added `@TODO` label
  and help text, and the op-spec said a tile takes no properties. The op-spec now lists them
  (`menuItem` and `tileType` still work), only what you pass is written (a tile with a query
  defaults to `Type=Count`), an unknown `size`, `type` or other enum value is refused, and
  the reply names keys it did not write and a missing label. Re-create tiles made earlier.
  The tiles knowledge topic no longer lists a `Small` size or calls a tile without a query a
  link tile.
- **The query create contract now says how to set ranges.** `properties.ranges` and
  `properties.dynamicFields` worked but were not in the op-spec, and `add-query-range`
  edits data entities only, so there was no documented way to filter an AOT query. Both are
  now listed, and the refusal on a query points to `properties.ranges`.
- **A new view no longer gets its own name as its label.** Without `properties.label` the
  create wrote the object name into `<Label>`, a literal where a label ID belongs. The
  element is now omitted; pass `label` (now in the op-spec) to set one.
- **A metadata file the compiler cannot load is no longer diagnosed as an update
  conflict.** The fix hint matched `OCC` inside the word "occurred", so build replies and
  `get_knowledge(kind="error")` suggested a retry loop. Short patterns now match whole
  words only, and "cannot be deserialized" gets the metadata hint.
- **Best-practice findings whose rule name does not start with `BP` are no longer
  dropped.** `run_bp_check` and `build_d365fo_project(bpCheck=true)` read only `BP…` rule
  names, so a finding such as `DataEntityDuplicateLabelCheck` was missing from the
  Findings list and the large-model summary, and once a BP baseline existed it appeared in
  neither the new nor the known findings, so the reply could say "no new findings". Such
  findings are now listed with their path and message; the first check against an existing
  baseline reports them as new. The eval loop counts them too, and scores a check
  `incomplete` when xppbp's totals exceed the findings it could read.
- **Creating a table with only one title field set no longer writes the same field into
  both.** The C# bridge defaulted `TitleField1` and `TitleField2` to the first two fields
  and then applied the caller's value over one of them, so `titleField1` set to the second
  field gave that field twice (and `titleField2` set to the first field did the same). The
  reply listed the pair as a best-practice default, and xppbp then reported
  `BPErrorTableTitleField2NotDeclared`. The default now fills only the title field you did
  not set, with a different field. The fix is in the bridge, so rebuild it: `d365fo-mcp
  update` asks for this, or stop the MCP server, run `dotnet build
  "<repo>\bridge\D365MetadataBridge\D365MetadataBridge.csproj" -c Release` (plus `-o` for
  an npm install) and start the server again. Tables already created this way keep the
  duplicate: change one of the two with `d365fo_file(action="modify")`.
- **`add-method` no longer writes LF-only lines into a CRLF file.** The method source went
  to the C# bridge with LF line breaks, and the bridge stores it as it is, so a method
  added to a class, table or form saved by Visual Studio (CRLF) came out with LF-only
  lines. The next bridge write of the same file re-saved earlier methods as CRLF, so in a
  call that added several methods only the last one kept them; the file was mixed until
  something rewrote it, and the diff showed the line-ending change. `replace-code` got the
  same fix in 1.22.0 (#1168); `add-method`, `add-display-method` and `add-table-method` now
  also send the source in the file's own line endings. Files already written this way keep
  their LF-only lines until the next write of the file or a manual fix.
- **Writing a method no longer flattens a multi-line `select` to one level.** The
  formatter that re-indents method source before it is stored dropped each line's own
  leading whitespace and gave every line that continues a statement exactly one level, so
  the `join`, `where` and `&&` lines of a nested select all landed in one column under the
  `select`. A continuation now keeps the offset you wrote from the statement's first line;
  only a line you did not indent deeper than that first line still gets one level. This
  covers `add-method`, `add-display-method`, `add-table-method`, methods passed to
  `create`, and data entity method edits. Methods already written flat stay that way
  until you rewrite them. (#1380)

## [1.26.2] — 2026-12-01

### Security
- **Upgrading to 1.26.2 or later is recommended for every installation.** 1.26.2 tightens
  which names and file paths the tools accept; see its *Fixed* entries.

### Added
- **The MCP Registry listing also offers a remote server** (#1346). Beside the local npm
  entry, `server.json` now has a `streamable-http` entry for a server you or your team host,
  for example on Azure: the client asks for the host name (`https://<host>/mcp/`) and an
  optional API key, sent as `X-Api-Key`. See docs/SETUP.md, Scenario E.

### Fixed
- **A streamable HTTP client no longer reports "Failed to open SSE stream" against the HTTP
  server.** The server has no server-to-client stream and answered a client's `GET /mcp` with
  404; it now answers 405, which such a client takes as "no stream" (#1346).
- **Every tool refuses a path where an argument takes a name.** For the arguments that name
  a model, a package, an object, a label file or a language (`objectName`, the `name` of
  `get_object_info` and `generate_object`, `modelName`, `model`, `packageName`,
  `labelFileId`, `language` and the like), a value holding `/` or `\`, or equal to `.` or
  `..`, is now refused before the tool runs, with a message naming the argument. Pass the
  name alone; paths go in `filePath`, `projectPath` or `packagePath`.
- **`update_symbol_index(filePath)` refuses a file outside the configured package roots**, as
  the `filePath` of `get_object_info` already does. A file in a repository checkout needs its
  root configured (`context.customPackagesPath` / `D365FO_CUSTOM_PACKAGES_PATH`).
- **The C# bridge follows a platform update instead of serving the old platform until the
  server restarts.** The bridge loads the platform DLLs once, when it starts, and keeps
  them loaded and locked. After a UDE platform update (a new XPP config whose
  `FrameworkDirectory` is the new platform folder, or a junction such as `Current` moved
  to a newer folder) it kept reading metadata with the old platform, and the old folder
  could not be removed while the server ran. Now, at most once a minute and only while no
  other bridge call is running, a call re-reads the platform paths (on UDE: the XPP
  config) and resolves junctions. When the platform changed, the bridge restarts on it
  first and logs one line. Paths pinned in `.mcp.json` context are not re-read, but a
  junction under them is still followed. Only a newer config of the environment the server
  started on is followed (same config name and model store); after switching environments,
  restart the server. If the new platform does not start, or starts without metadata, the
  bridge goes back to the previous one and tries again later. `BRIDGE_PLATFORM_CHECK_MS`
  (`bridge.platformCheckMs`) sets the interval, 0 turns the check off. A failed check is
  logged and never fails the call.
- **`get_object_info` finds a class, form or EDT that was written outside the server, and
  files changed while the server was down are indexed at start.** An object written by
  Visual Studio, a script, another tool or a git pull is in the model folder before it is
  in the symbol index. The table, enum, view, query and map readers already looked on disk
  on an index miss. The class, form and EDT readers answered "not found" until someone ran
  `update_symbol_index`, and an agent then took the object for missing or created it
  again. Now these three readers look in the model folder on a miss, index that one file
  (as `update_symbol_index(filePath)` does) and answer from it, with a line saying so. And
  15 s after start, a background pass re-indexes, one model at a time, the files of the
  custom models of the workspace that changed since that model was last built or checked
  at start. It reuses `update_symbol_index(model)` but does not read a whole model whose
  files were indexed by the full build. An index built before this version falls back to
  the time of its latest write, until a pass or a rebuild records the model. Files deleted
  meanwhile are removed only when the index holds their absolute path (indexed one by
  one); rows of the full build stay until the next build. A model where nothing changed
  costs one directory walk. The class reader now also finds a class asked for in another
  casing. `update_symbol_index(model)` no longer scans the whole symbol table to list a
  model's files (seconds on a large index), and now finds a model whose package folder is
  a junction. Set `REINDEX_CHANGED_ON_STARTUP=false` (`index.reindexChangedOnStartup`) to
  turn the pass off.

### Security
- **SECURITY.md lists GHSA-39ch-33j7-5292 and names 1.26.x as the supported version.** It
  still named 1.17.x. An HTTP deployment needs 1.26.1 or later and Node.js 24.22.1 or
  later. The row of GHSA-8764-fh3m-wf7g now shows its assigned number, CVE-2026-114123.

## [1.26.1] — 2026-12-01

### Fixed
- **`run_bp_check` no longer answers "✅ BP Check passed" when `xppbp` crashed.** The
  checker's exit code was not read, so a run that broke off without printing a finding
  (a crash, a timeout, a process that could not be started, or no output at all) was
  reported as clean. Such a run now answers "❌ BP Check did NOT complete — this is not a
  pass." as an error, with how the process ended and whatever it printed; in a batch only
  that object is marked "NOT CHECKED". It also records nothing in the findings baseline and
  adds no reproduced pipeline findings. A "Fatal Error" reported by `xppbp` (for example an
  unknown module) now gives the same answer instead of "completed with issues". This applies
  to `build_d365fo_project` with `bpCheck: true` too; the build's own verdict is unchanged.
- **`get_workspace_info` on a server nobody has set up no longer contradicts the first-run
  hint** (#1346). The hint at the top of the result says to run `npx d365fo-mcp setup`; the same
  result then ended with "YOU MUST STOP … the configured model name "null" is a placeholder" and
  pointed at `.mcp.json`, so a new user got two different instructions. While the hint shows, that
  block is left out. On a configured server with no model name, the block now says that no model
  name is configured or detected instead of calling `"null"` a placeholder, and names the server's
  configuration file next to `.mcp.json`.
- **`d365fo_file(action="create")` and the table, form and report scaffolds of
  `generate_object` write the object where they say they do on a server that is not on
  Windows.** They turned the target path into backslash form for the reply and the `.rnrproj`,
  and then used that same string to write the file. On Windows the two are the same path. On
  Linux or macOS a backslash is an ordinary character in a file name, so the object went into
  one file in the server's working directory, named after the whole path
  (`\tmp\…\AxClass\MyClass.xml`), and the folder under the metadata root stayed empty. The
  file is now written through the native path. The reply and the project entry still show the
  backslash form. Nothing changes on Windows.
- **`d365fo_file(action="delete")` removes the deleted object's BP suppressions on a server
  that is not on Windows too.** It built the path of the model's `AxIgnoreDiagnosticList` folder
  with backslashes whatever the object's path looked like. Off Windows that folder was never
  found, and the stale `<Diagnostic>` entries stayed without a word. It now joins with the
  separators the object's own path uses. Nothing changes on Windows.

### Security
- **GHSA-39ch-33j7-5292 — HTTP mode checks the API key before it reads a request body,
  and refuses compressed request bodies.** The body parser ran ahead of the key check, so
  the server decompressed and parsed the body of a request it then rejected. The key is now
  checked first, and a request with a `Content-Encoding` (`gzip`, `deflate`, `br`) is
  answered with 415, with or without a key; a client that compresses its requests has to
  send plain JSON. Responses are still compressed. Applies to HTTP mode, including Azure
  App Service; stdio is not affected. Also run Node.js 24.22.1 or later, which fixes a flaw
  in its Brotli decoder (CVE-2026-111497): on Azure App Service, the `Node:` line in the
  startup log shows the version in use. Reported by DavideWasTaken; fixed in #1362.

## [1.26.0] — 2026-11-30

### Added
- **`d365fo-mcp serve` runs the stdio server for an MCP client, and the server is ready to be
  listed in the GitHub MCP Registry** (#1346). An npm installation had no stdio entry: the
  `d365fo-mcp` command opens the interactive menu, and `start` prints prompts to stdout and runs
  HTTP. `serve` never prompts, keeps stdout for the protocol, and finds the installation `setup`
  configured by itself (an npm-installed server looks for its config inside the package; until
  now only the `D365FO_CONFIG` that setup writes into `.mcp.json` bridged the two).
  `--instance <name>` serves an instance, and a `D365FO_CONFIG` the client sets still wins. The
  new `server.json` describes the npm package for the registry, `package.json` carries the
  matching `mcpName`, and the release workflow publishes the listing after `npm publish`, without
  blocking the release if the registry is down. The listing appears from the first release that
  includes this. See docs/SETUP.md, Scenario E.
- **A server started before `setup` has run says so where the agent reads it** (#1346). With no
  configuration file and no metadata index, a stdio server started anyway, answered some calls
  through the C# bridge and returned empty results for the rest; the only hint was on stderr,
  which a user in the client never sees. It now sends a note in the `instructions` of its
  initialize result, in front of the first tool result of the session and in front of every
  `get_workspace_info` result, naming the command to run (`npx d365fo-mcp setup`, or
  `npm run setup` in a git checkout), the Node.js 24 requirement, and that the server must be
  restarted afterwards. Tools are not refused. It never shows on an HTTP server, on a server that
  read a configuration file or has `DB_PATH`, `METADATA_PATH` or blob storage set in its
  environment, or on one with a real index (5 MB or more; the empty database the server creates
  on its own first start does not count).
- **`validate_code` reports an interface method written with `;` instead of a body
  (INT001).** X++ interface methods have an empty body, `public void run(str _a) { }`. An
  agent used to C# writes `void run(str _a);`, and the compiler then stops with a fatal
  "'{' expected" plus errors on the implementing classes and the callers that never name
  the semicolon. The new error-severity rule looks only after an `interface` declaration,
  inside its braces or after them, the way AxClass XML stores the methods. Over the 67,290
  AxClass files of a platform install it reports nothing. With every shipped interface
  method's body replaced by `;`, it finds 6,838 of the 6,842 (the four it misses return a
  .NET generic type). The rule count in docs/ARCHITECTURE.md is 57.
- **`d365fo-mcp index` indexes binary ISV models, also from an npm install, and `setup`
  offers the ones it finds.** Models shipped as compiled output only (`bin\*.dll`, no
  object XML) could be indexed signatures-only only by hand from a git checkout: the npm
  package held neither BinaryModelExtractor nor the `extract-binary-models` import, and a
  full rebuild (`extractMode: "all"`) deleted what the import had written. Now the setting
  `index.binaryIsvModels` (`BINARY_ISV_MODELS`, names or masks such as `ContosoIsv*`) makes
  `d365fo-mcp index` build the extractor on first use (Windows, .NET SDK; rebuilt when an
  update changes it or the platform is upgraded), dump those models from the packages path
  and import them after the extraction, so every rebuild keeps them. `index.binaryIsvDumpPath`
  (`BINARY_ISV_DUMP_PATH`) imports a dump made on another machine or in a pipeline instead,
  which also works on Linux, macOS and UDE. `d365fo-mcp index --binary-only` re-imports just
  those models and indexes only them (after an ISV update, without a full rebuild), and
  `--force-binary` imports models built for another application version. `setup` and
  `instance add` list the compiled-only packages of a traditional packages path, with their
  publisher, and preselect the ones not published by Microsoft. If the ISV step fails, the
  index is still built without the models and the warning names the command to retry. Nothing
  changes until the setting is set. See docs/BINARY_ISV_MODELS.md.
- **The Dataverse sign-in on UDE says in the log why it opened the browser.** A test run
  could open a new sign-in tab for nearly every call it made to the environment, and
  nothing showed why the silent renewal before each of them failed: the error was
  swallowed. Now the server writes timestamped `[dataverse-auth]` lines with the process id
  to stderr: failed silent requests with msal's error details and the state of the account,
  silent renewals, numbered browser sign-ins, token cache writes and reloads (with token
  counts before and after), and msal's own warnings. Tokens, account names, email addresses
  and profile paths are never logged. To keep the lines, set `LOG_FILE` (`server.logFile`)
  and restart the server.
- **`workspace.excludeModels` takes a model out of the workspace's models, whatever its
  solution says (#1342).** A customer's build solution holds a project for every ISV model
  shipped as source, only so that the pipeline compiles it. With the workspace's project in
  that solution, those ISV models counted as developed in the workspace, so an agent edited
  an ISV class in place instead of being refused and pointed to an extension. Now the models
  listed in `workspace.excludeModels` (`D365FO_WORKSPACE_EXCLUDE_MODELS`) are refused like
  any other custom model, with the extension route, even when the solution,
  `workspace.models` or the main model's `<InternalsVisibleTo>` names them. The refusal says
  the model is excluded and that removing it from the list is the user's decision. The
  model of the workspace's own project cannot be excluded. Re-read before every write, like
  `workspace.models`.
- **New optional `tfvc` tool: pending changes, history and check-in with work items for metadata
  under TFVC.** On a VM whose PackagesLocalDirectory and projects sit in a TFVC local workspace,
  the agent can list pending and detected changes (`status`), pend adds and deletes, undo, diff,
  and check in (`checkin`, dry run by default) — then link each work item to the changeset and,
  for `resolve`, move it to the state Visual Studio would: the transition from its current state
  whose actions contain `Microsoft.VSTS.Actions.Checkin` (TF.exe 17.x has no `/associate` or
  `/resolve`, so this goes through the REST API after the check-in; a failed work item update is
  reported on its own and does not undo the changeset). Every path of add, delete, undo and
  check-in must be inside the active model, its descriptor, the active project folder or
  `tfvc.extraPaths`, so a check-in can never sweep up the Microsoft packages of an unignored
  PackagesLocalDirectory; a project or extra folder that reaches a packages root or a
  Microsoft model is ignored. `history`, `view` and `diff` with a version read a file's changesets
  and its older content, for debugging; being read-only they accept any mapped file, and they
  read through the server path, so they work even when the VM's workspace belongs to another
  user. A check-in into such a workspace is refused by TF.exe (TF204017); the tool then says so
  and lists the ways out instead of reporting a login failure. `tfignore` suggests a `.tfignore`
  without writing it; packages without a descriptor (usually binary ISV packages, which may be
  under version control) are left commented out for the user to decide. Published only when
  `tfvc.enabled` (`D365FO_TFVC_ENABLED`) is true. New settings: `D365FO_TF_PATH`,
  `D365FO_TFVC_COLLECTION`, `D365FO_TFVC_EXTRA_PATHS`, `D365FO_TFVC_RESOLVE_STATE` (override
  only), `D365FO_TFVC_TIMEOUT` and the secret `AZURE_DEVOPS_PAT` (passed to TF.exe as an OAuth
  login), needed for check-in, work items, history and older versions when the VM has no cached
  credentials. `d365fo-mcp config tfvc` asks for the token right after enabling the tool, with
  hidden input; left empty, the tool stays local (status, add, delete, undo, diff of pending
  edits). See docs/TFVC.md.

### Changed
- **`setup` run through `npx` writes a `.mcp.json` entry that survives npm pruning its cache**
  (#1346). It used to write `node <npx cache>\dist\index.js`, a path npm may delete at any
  time, after which the editor could no longer start the server. Run from the npx cache, `setup`
  and `instance add` now write `npx -y d365fo-mcp serve` with the same `D365FO_CONFIG`. A git
  checkout or a global install (`npm install -g`) keeps the direct path. If your `.mcp.json`
  points into a folder named `_npx`, re-run setup or switch to the `serve` form.
- **`get_object_info` on a form lists its methods 15 at a time, like a class.** The control
  tree was already capped at 150, but every form method was listed, and through the bridge
  each one came with up to 400 characters of source. A platform form such as `SalesTable`
  has 180 methods, so the method list was most of the answer. Now the first 15 are shown
  with "180, showing 1–15", a line names the next `methodOffset`, and
  `options={methodOffset: 15}` returns the next page. The summary still counts every
  method. A form with 15 methods or fewer looks as before.
- **A workspace can develop several models: its test model, or a solution split across
  models, is written into like its main model (#1332).** The server treated the model of
  the workspace's project as the only one it develops. `create` replaced an explicit
  `modelName` with the project's model, so `create(modelName="ContosoTests")` quietly wrote
  into the main model. `modify` and new labels registered objects of another model into the
  active project, whose build then fails on them. Each write that configuration allowed into
  another model carried a note telling the agent to undo it. Now a model belongs to the
  workspace when it is the project's model, when a project of the same `.sln`/`.slnx`
  builds it, when the main model's descriptor names it in `<InternalsVisibleTo>`, or when
  the new setting `workspace.models` (`D365FO_WORKSPACE_MODELS`) lists it, and
  `workspace.excludeModels` does not (see Added). The solution is the one of the project the
  server detected or `workspace.projectPath` names, or the one `workspace.solutionPath`
  names. When several projects build the main model and none of them was picked, no
  solution is read: every solution that listed any of them counted at first, and one build
  solution was enough to make every ISV model it compiles writable in place (#1342).
  `D365FO_CROSS_MODEL_WRITE_MODELS` is its older name and still works. Writes into these
  models are neither refused nor flagged. `create` honours `modelName`, and refuses a
  `modelName` that names a Microsoft model or a `projectPath` of another model. Objects and
  label files go into the project of their own model. When there is no such project, or
  several, the reply says so and the object goes into no project. `get_workspace_info`
  lists the other models. Writes into any other custom model are still refused, and a
  refused `create` of a new object now names the workspace's models to use instead of
  suggesting an extension. With `workspace.allowCrossModelWrite`
  (`D365FO_ALLOW_CROSS_MODEL_WRITE`) each write outside these models carries a one-line,
  factual note. Nothing to do when the test model's project is in the same solution.
  Otherwise add the models to `workspace.models`.
- **The write policy is read from the config file too, and the refusal names that file.**
  `D365FO_CROSS_MODEL_WRITE_MODELS` and `D365FO_ALLOW_CROSS_MODEL_WRITE` could only be set
  in the `.env` the server loads, which in an npm installation sits in the package folder:
  an update deleted them, and the refusal did not say which file it meant.
  `workspace.models` and `workspace.allowCrossModelWrite` now go into the JSON config next
  to `D365FO_CONFIG`. They are re-read from it before every write, like the `.env`, so an
  edit applies without a restart, and the refusal names the config file's path.
- **`d365fo_file(action="undo")` and `get_workspace_info(changes=true)` understand TFVC.** With
  the `tfvc` tool enabled, undo of a file outside git that has a pending TFVC change runs
  `tf vc undo` (an edit goes back to the server version; a pending add is un-pended and the file
  deleted only if this session created it) when the file is inside the tool's scope, and is
  refused outside it; and the changes view lists the TFVC pending and
  detected changes in scope with the diff of the pending edits, where it used to say there was
  nothing to review.

### Fixed
- **A form control bound to a display method of a table extension class is written
  `<ExtensionClass>.<method>`, and checked everywhere, so the pipeline build no longer fails
  on it.** A display/edit method that an `[ExtensionOf(tableStr(<Table>))]` class adds was
  written as the bare `<DataMethod>` name. The incremental local build, which does not
  recompile the form, passed; the pipeline's full xppc build failed with "The data method
  '…' was not found on the data source '…' or its base table/view". Now, for a form or form
  extension written by `d365fo_file` (create with `xmlContent`, and every modify such as
  `modify-property` DataMethod), the data source's table is resolved (in a form extension
  also from the base form). A method on the table, its base tables, its maps, the kernel
  record (`titleFields`), the data source, the form itself, or an extension class of the
  form or its data sources stays bare. One that exactly one extension class of that table
  declares is rewritten to `<ExtensionClass>.<method>`, and the reply says so. One that
  several classes declare, or none, is refused and nothing is written (a modify puts the
  file back). An explicit `Class.method` must name a class that extends that table, the form
  or one of its data sources, and declares the method. Checked against all shipped forms
  and form extensions: none of their 19,045 DataMethods is reported.
  `validate_code(mode="references", codeType="xml-form")` and
  `object_patterns(domain="form", action="validate")` report these as errors (rule FDM001),
  with the name to write. The form check `build_d365fo_project` runs on the package after a
  successful build now covers every form and form extension of the model, so the ones
  already there are found too. Errors that were already in a file do not block an unrelated
  modify; the reply lists them.
- **The `tfvc` tool names an unmapped file and a missing sign-in.** A diff of pending
  changes for a file outside every working folder mapping went to the server and came back
  as `TFVC_DIFF_FAILED` with TF30063 "not authorized"; it now answers `TFVC_UNMAPPED`, as
  `add`, `delete` and `undo` do for such a file. A local command refused for want of a
  sign-in answers `TFVC_AUTH` and says to connect in Visual Studio, since these commands
  do not use the PAT. A single file TF.exe could not process is `TFVC_COMMAND_FAILED`, no
  longer `TFVC_PARTIAL`, and `status` no longer suggests a check-in when nothing in scope
  is mapped.
- **`project add-object` finds a security policy, configuration key, license code, macro,
  tile, KPI, service, service group, aggregate measurement or business event on disk.**
  The on-disk lookup kept its own list of object type folders, which knew 30 of the types
  `create` writes. For the other ten, `d365fo_file(action="project",
  operation="add-object")` answered "no such file on disk" for a file `create` had just
  written, so a security policy created with `xmlContent` could be in no project with no
  way to register it. Reads and deletes that go through the same lookup missed those types
  too. Now `create`, the project registration and the lookup share one map
  (`src/metadata/aotFolders.ts`), and a test fails when a `create` object type has no
  folder in it.
- **A new project imports the build tasks of the Visual Studio tools installed now, not
  those of an older project.** `d365fo_file(action="project", operation="create")` copied the
  build-tasks `.targets` name from an existing project of the model, which after a Visual
  Studio upgrade could be a file that no longer exists. Now the `.rnrproj` comes from the
  project template of Visual Studio's Finance and Operations extension, or from a built-in
  copy of it when the extension is not installed. The result names the template it used.
- **UDE test runs and deployments no longer open a new sign-in tab in the browser for
  almost every call.** Since 1.25.1, the server forgot every token it got after it
  started: each call to the environment went back to the tokens the server had at start.
  If those still worked, each call quietly fetched a new token. If they didn't, each call
  opened a new sign-in tab, which the browser usually completed at once. Now the server
  keeps the tokens it gets, so it signs in or renews a token only when needed.
- **A Dataverse sign-in completed while its page was being shown again no longer fails the
  call.** When the call that started a browser sign-in on UDE had given up, the next call
  showed the same page again; if the sign-in finished during that moment, the call failed
  with a TypeError instead of returning the token. It now returns the token.
- **A `{` inside a string no longer drops the methods after it.** Creating a class, table
  or table extension from `sourceCode` split it into methods by counting braces in the raw
  text, so an unbalanced brace in a string literal or comment — such as the `'{4:'` an
  MT940 parser searches for — left a method body open, and every method after it was
  dropped while the create reported success.
  Braces are now matched with string and comment content ignored. A `{` that really is
  never closed fails the create with its line number and the line that opens the block,
  and nothing is written — not even the label that raw `label` text would have been turned
  into; a table extension is no longer written without its methods.
  When the object already exists, the suggested `modify` call reports the same problem
  instead of leaving the methods out without a word.
- **A comment with a `(` after a method's signature no longer renames the method.** Creating
  a class, table or table extension from `sourceCode` named each method after the word
  before the last `(` of its signature, comments included, so
  `List subDictMethodList(boolean _firstOnly = false) // … reasons (stop early)` was written
  as a method named `reasons`. The parameter list is now found with comment and string
  content ignored, as the braces already were. Splitting every shipped class back into its
  methods (36,570 classes in seven packages) now names all of them as shipped; 14 classes
  came out with a wrong name before.
- **`add-method` with several methods no longer merges them at a `{` in a single-quoted
  string.** `d365fo_file(action="modify")` splits a `sourceCode` holding several methods
  into one `add-method` each, but its splitter recognized only double-quoted strings. A
  brace in a single-quoted or verbatim string, such as `'{4:'`, opened a block that never
  closed, so every method after it was added as part of the one before. It now uses the
  same X++ lexer as the rest of the server.
- **An unreadable configuration file stops `d365fo-mcp index` instead of rebuilding
  everything on defaults.** A `config/d365fo-mcp.json` that is not valid JSON (most often a
  Windows path written with single backslashes, `"K:\AosService\..."`) used to cost one
  "[config] Cannot parse" line, after which every setting fell back to its default. For an
  index build that default is `extractMode: "all"`: a custom rebuild of a few minutes became
  a full extraction of the whole packages path that emptied the metadata folder and the
  database. Now `extract-metadata`, `build-database`, `build-fts` and
  `extract-binary-models` exit with code 1 and name the file. `d365fo-mcp index`, `setup`,
  `config` and `instance upgrade` refuse before doing anything. No save overwrites the broken
  file any more (one would have replaced it with only the values that run wrote).
  `d365fo-mcp doctor` reports it as a failure. The same applies to an unreadable
  `secrets.json` and to a `D365FO_CONFIG` that names a missing file. The MCP server still
  starts on defaults and logs the error, as before. Fix the file (use `\\` or `/` in paths)
  and run the command again.
- **`extract-binary-models` keeps the extract mode and environment of the extraction it adds
  to.** The import rewrote the extract manifest as `extractMode: "all"`,
  `environment: "traditional"` whatever the extraction before it recorded; only the list of
  custom models was merged.

## [1.25.1] — 2026-11-23

### Added
- **`d365fo-mcp session --host claude|copilot` finds the log for you, and `--last <n>` reads the
  n most recent sessions (#1329).** The command used to need the full path of one log file, and
  both hosts hide it: Copilot Chat keeps it under a workspace hash, Claude Code under the
  project's path with every character that is not a letter or digit turned into `-`. With
  `--host` the command looks in the current folder (or the one given with `--project` /
  `--workspace`), takes the newest logs, and skips any under 2 KB (an empty or abandoned chat).
  The folder must be the one the host was opened on: a workspace opened on a sub-folder is a
  different workspace and is not swept in. With more than one session the output is a report
  each plus a one-line-per-session table, and `--json` prints an array of the usual objects
  (one session is still one object). A log that cannot be read or fitted is named and makes
  the exit code 1, as before. An explicit `<log>` wins over `--host`.
- **`d365fo-mcp session` says how many single-call turns visibly depended on the turn before.**
  When a call's arguments contain a value (a GUID, a number of four or more digits, such as a
  line number) that the previous turn's result was the first to show, that turn could not have
  been batched with it. The report gives the count as a lower bound and `--json` carries it as
  `roundTrips.chainedSingleCallTurns` (null when the log has no call arguments). It is a weak
  bound: what a model decides to look for after reading a result leaves no trace in a log.
- **`d365fo-mcp session` shows the session total Claude Code records, and prices 1-hour cache
  writes at their own rate.** Newer Claude Code versions keep a running total for the whole
  session, helper agents included: a `cost-state` line in the main transcript with the cost in
  USD and the tokens per model. The report now shows it as the host's recorded figure, next to
  the per-request figures and never mixed into them, with how much of it the requests in the log
  account for. That total also counts requests the transcript does not write as assistant
  messages, so when the log holds less than 95 % of a token class the report warns that its
  figures understate the session. It is left out with `--no-subagents`, since it covers the
  helpers. Cache writes have two lifetimes, 5 minutes and 1 hour, at different prices:
  `--rates` takes an optional fifth value for 1-hour writes (read from each response's
  `usage.cache_creation`); without it every write is priced at `<cacheWrite>`, as before.
  `--json` gains `recorded` and `totals.cacheWrite1hTokens`; `schemaVersion` stays 1. Cost mode
  and exit codes are unchanged (#1318).
- **`d365fo-mcp session` counts round trips per MCP server.** The single-call share covers every
  tool, the host's own included, and in a Claude Code session most calls are file reads,
  searches and helper agents, which no server change can move. The round-trip section now adds
  one line per MCP server: of the tool-turns that called it, how many issued exactly one call
  (the same definition as the overall figure). The server is read from the logged tool name
  (`mcp__<server>__<tool>`, `mcp_<server>_<tool>`). `--json` gains `roundTrips.byServer`;
  `schemaVersion` stays 1. Copilot reports gain the same lines (#1318).
- **`d365fo-mcp call` and `d365fo-mcp tools` run the server's tools from a shell.** Agents that
  work through a terminal instead of an MCP client, and scripts, had no way to reach the tools.
  `d365fo-mcp tools` lists a running server's tools, one line each, and `d365fo-mcp tools <name>`
  prints one tool's full description and arguments. `d365fo-mcp call <tool> key=value …` calls
  one and prints its answer exactly as an HTTP client receives it; values are typed from the
  tool's schema (`a.b=…` sets a nested field, or pass one JSON object), and a key the schema
  does not list is refused with the ones it does. Both reach a server already running in HTTP
  mode (`d365fo-mcp start`): the root server's port on this machine by default, `--instance`,
  or `--url` / `D365FO_MCP_URL`. They never start one, so the index loads once rather than on
  every call. Exit code 0 when the tool answered, 1 when it answered with an error or not in
  time, 2 when nothing was called. The configured API key is sent only to the local server; for
  another URL pass `--api-key` / `D365FO_MCP_API_KEY`.
- **`labels` can list the labels of a label file (`action="list"`).** There was no way to
  audit a label file: `search` needs a text, `info` needs an id. `labels(action="list",
  model, labelFileId)` returns one line per label (`@File:Id — "text"  ;comment`, text in
  `language`, default en-US); `verbose=true` shows all languages. Optional filters, passed
  in `params` and documented in `get_knowledge(kind="op-spec", topic="labels")` (this keeps
  the published schema inside its size budget): `idPrefix`, `comment` (case-insensitive
  substring of the developer comment, any language) and `missingLanguage` (no non-empty
  translation in that language; a translation that merely equals en-US is not detected).
  Paged with `maxResults` (default 50, max 500) and `offset`; a page is also cut at about
  10,000 characters, and the footer always says how many more matched, the total and the
  exact next call. It reads the .label.txt files of every language on disk with the
  indexer's parser, so labels the index does not hold yet, and languages left out of
  `LABEL_LANGUAGES`, are covered. `action="list"` used to be silently treated as `info`;
  `list-files` still is.

### Changed
- **`d365fo-mcp session` calls its `floor there` figure an upper bound.** It prices every
  single-call turn at the cost of one empty round trip and described that as what batching them
  would have been worth. That holds only if none of those turns needed the result of the one
  before, which a log cannot show; the line now says "up to" and "upper bound", and sits next to
  the new `chained` line. The number itself is unchanged.

### Fixed
- **Two statements about Claude Code transcripts in the 1.25.0 notes and docs.** A tool call that
  appears on more than one line comes from the request copies Claude Code writes
  (`api-request-blob` lines, already skipped), not from resumed sessions; and newer Claude Code
  versions do record a session total (above), only no cost per request. The reader comment,
  `docs/QUICK_START.md`, `docs/TESTING.md` and the CLI help now say so (#1318).
- **`labels(action="search")` finds a label by a developer comment that contains a hyphen,
  such as a ticket tag (`TICKET-101`).** FTS5 rejects an unquoted hyphenated word, the search
  fell back to a LIKE scan, and that scan only compared label text and id, so the comment
  was never looked at and the answer was "No labels found". Hyphenated words are now quoted
  for FTS5 (phrase match, still on the index), and the LIKE fallback (queries with `_` or
  `%`, or only punctuation) also searches the comment.
  A hyphenated word now matches as a whole word ("e-mail" no longer finds "e-mails" through the
  hyphen path).
- **A `labels` result is no longer cut at 5,000 characters.** `labels` had the default cap,
  with advice naming parameters it does not have. The cap is now 12,000, with advice that
  names `maxResults` and `offset`.
- **The first label of a .label.txt that starts with a UTF-8 BOM is parsed with its real
  id.** The BOM used to become part of the id, so that label was indexed under a wrong id;
  re-index to correct existing rows.
- **`modify-property` with `propertyPath="Tags"` now works on security privileges, duties,
  roles and their extensions.** The call was refused up front ("not supported by the bridge")
  because those object types were not admitted to the modify gate, although the Tags editor
  already knew their element position. Same semantics as for menu items: replace by default,
  `tagsMode=add|remove`, empty value removes, idempotent, element written ahead of
  `<EntryPoints>` / `<Privileges>` / `<Duties>`. Any other property on a security object is
  refused with a message naming the supported one. The `modify-property` op-spec lists the
  types.

## [1.25.0] — 2026-11-20

### Added
- **`d365fo-mcp session` reads Claude Code transcripts too.** The command only understood
  Copilot Chat's `main.jsonl`, so sessions on Claude Code (the README's other host, and the one
  the eval loop's implementer runs on) could not be measured. It now sniffs
  `~/.claude/projects/<project>/<sessionId>.jsonl` by content and reports round trips, per-tool
  result size and carry, and where the prompt tokens went. One response that Claude Code writes
  as several lines is counted once (by `message.id`), and a tool call copied into a resumed
  file is counted once (by `tool_use_id`). Failures come from the log's own `is_error`, and
  results are never truncated, so carry is exact rather than a lower bound. The transcript
  records no cost, so without `--rates` the report is tokens only and exits 0 (not the
  fit-refused exit 1). New options: `--rates <cached>,<uncached>,<cacheWrite>,<output>` takes
  your own price per million tokens and adds the cost attribution (the repo keeps no price
  table), and `--no-subagents` leaves out the helper agents. Helper agents the session started
  (`<sessionId>/subagents/agent-*.jsonl`, typed from `agent-*.meta.json`) are read by default:
  the report covers the whole session, round trips and carry are counted per agent, and a
  per-agent table shows requests, calls, single-call turns and average prompt size. Tool time is
  the gap between the call and its result, labelled as wall time because it includes any
  permission prompt. `--json` gains `costMode`, `durationKind`, `agents`, per-tool
  `carryTokens` and `totals.cacheWriteTokens`; `schemaVersion` stays 1 because nothing was
  removed or renamed. Copilot output is unchanged. No tool and nothing in `tools/list`
  changes (#1318).
- **`labels` can delete a label (`action="delete"`).** Removing an unused label meant
  hand-editing every language's .label.txt. `labels(action="delete", labelId, labelFileId,
  model)` (`labelId` plain or as `@File:Id`) removes the label line and its ` ;comment`
  line(s) from the .label.txt of every language of the label file, keeping encoding, line
  endings and order, and drops the label from the search index. X++ sources and AOT XML of
  the model (plus `searchPaths`) are scanned for `@File:Id` first: a reference refuses the
  delete and is listed, unless `force=true`. `dryRun=true` previews and writes nothing; a
  missing label gets a clear message; a label file `_Extension` is refused unless
  `allowExtensionLabelFile=true`. `force` and `searchPaths` are documented in
  `get_knowledge(kind="op-spec", topic="labels")`.
- **Unmapped fields can be added to a data entity or entity extension without hand-edited
  XML.** `add-field` on `data-entity` and `data-entity-extension` wrote only mapped fields
  (`dataField` + `dataSource`), so a virtual or computed column (a Base64 content field filled
  in code) forced a hand edit of the entity XML. Pass `unmapped=true`, a type and no `dataField`/`dataSource`:
  `fieldType` (EDT), `fieldBaseType` (String, Integer, Int64, Real, Date, Time, UtcDateTime,
  Enum, Container, Guid) or `fieldEnumType`; a bare `fieldType` still needs the binding.
  It writes `AxDataEntityViewUnmappedField<Type>` with `<ExtendedDataType>` / `<EnumType>` and
  `<IsComputedField>No</IsComputedField>` (the member order of shipped entities) at the end of
  `<Fields>`; no datasource is needed and the query, keys, public names and staging reference
  are untouched. `computedFieldMethod` (+ `sourceCode`) on a data-entity makes it a computed
  column. `create` of a `data-entity` takes the same in `properties.fields[]`: an entry with
  `unmapped: true` (plus `type` or `enumType`; `edt`, `stringSize`, `label`) is an
  unmapped field, left out of the query and never the key (one mapped field is still
  required; every other entry stays mapped, whatever keys it carries). The result reminds that the DMF staging table
  needs the same column (`create` with `dataManagementEnabled` already adds it; `add-field`
  does not). Existing mapped calls behave as before.
- **Objects and elements can carry a `<Tags>` label without hand-edited XML.**
  `Tags` was rejected by modify-property (`Unknown AxTable property 'Tags'`), unknown to
  create, and missing from every add-* operation, so developers edited the XML by hand to
  tag what a change added. Now: (1) `modify-property propertyPath="Tags"` works on every
  object type that has the property (table, enum, EDT, class, form, query, view, map, data
  entity, menus and menu items, security privilege/duty/role, services, configuration key,
  tile and the extension types); it replaces by default, `tagsMode="add"|"remove"`
  combines with the existing tags, and an empty value removes the element. (2)
  `properties.tags` on create, and `tags` on add-field, add-relation (also on its
  constraints), add-index, add-field-group, add-enum-value, add-method,
  add-table-method and add-display-method, and on modify-field / modify-enum-value to
  retag an existing element (a call that only carries `tags` no longer needs the bridge).
  Several tags: `"A, B"` or `["A","B"]`. (3) New setting `D365FO_DEFAULT_TAG` (.env, or
  `workspace.defaultTag` in the config file): written on every object created and every
  element added when the call passes no `tags`, never over a tag that is already there;
  `tags=""` opts out for one call. Unset (the default) changes nothing. Every result says
  which tag was written and where it came from. The element is written in the position
  the serializer uses (a misplaced `<Tags>` is dropped without warning): checked by
  removing and re-inserting every tag in about 1,950 shipped objects and elements.
  `AxTable` ordering gained `Tags` (between `TableGroup` and `TitleField1`). Written by
  this server's XML step after the bridge, so no bridge rebuild is needed. Not covered:
  add-control, query/data-source/mapping add-* operations, form-extension and view/map
  fields, reports; and an object type with no verified position is refused rather than
  guessed.
- **A model descriptor's `InternalsVisibleTo` and a project's .NET references can be
  edited without hand-written XML.** (#1286) The test model has to be listed in the
  product model's `<InternalsVisibleTo>`, and `System.Security` (for `ProtectedData`)
  has to be a `<Reference>` in the project; agents edited the descriptor and the
  `.rnrproj` by hand for both. `add-module-reference` / `remove-module-reference` on
  `model-descriptor` now take `params.internalsVisibleTo: "<TestModel>"` instead of
  `moduleReference` and edit `<InternalsVisibleTo>` the same way (sorted placement, a
  case-insensitive duplicate refused, BOM and line ends kept, a descriptor with no such
  element reported, not given one; 19 of the 213 shipped descriptors have none).
  `d365fo_file(action="project")` `add-object` / `remove-object` accept
  `objectType: "reference"` with the assembly as `objectName` (`System.Security`, or a full
  name): it writes `<Reference Include="..." />`, sorted among the project's references,
  matched by simple name so a full name counts as the same reference. There is no file
  lookup or orphan check, and no HintPath (a GAC assembly needs none). Neither adds a
  schema value, so the tool schema is unchanged.
- **`get_knowledge("data-entity-import-traps")` explains the five data-entity and table
  traps that only show at DMF / OData import** (#1285). The topic covers the two that
  `validate_code` now warns about (`ENT001`, `XML011`) and the three it cannot decide:
  several copies of one child table narrowed by a discriminator range (reads are filtered,
  writes all hit the same row, so "The record already exists"; needs `findEntityDataSource`
  and `insertEntityDataSource` overrides), a changed alternate key on a table behind a
  set-based entity (breaks the entity sync after deployment), and a lookup index without
  `<AllowDuplicates>Yes</AllowDuplicates>` (a unique index in SQL). The last one is
  deliberately not a rule: 14,451 of 24,455 shipped table indexes have no `AllowDuplicates`
  element and nearly all are intended unique indexes, and "lookup" is a purpose the XML does
  not state. The "staging key misses entity key fields" variant needs the entity and its
  staging table together, so it is guidance too. `data-entities` now points to the topic.
- **`get_workspace_info` says what the UDE environment is doing** (#1283). On a UDE with
  `environment.dataverseUrl` set, the reply gains a short `## UDE environment` section
  read from the environment's operation history (`msprov_operationhistory`): the operation
  running now (a deploy, test run, copy or update, which the environment runs one at a time
  and during which its web endpoint may answer HTTP 503), how the last deploy ended and
  when, and how many local files are newer than that deploy, so a test run against an
  older build is no surprise. The "newer than the deploy" reference is the start time this
  server recorded for its own last deploy, else the environment's. The section is omitted,
  with no error, when the machine is not a UDE, no Dataverse URL is set, the server is not
  signed in yet (this read never opens a sign-in page; sign in by running a UDE test or
  deploy) or the environment does not answer within 4 seconds.
- **`validate_code` warns about two data-entity traps that only show at import time**
  (#1285). Neither raises a build error or a BP rule, and both surface only when data is
  imported through DMF or OData. `ENT001` (any XML code type, run it on an
  `AxDataEntityView`) flags a child data source with `UseRelations` = Yes and no
  `<Relations>` of its own: the generated `saveDataSources()` can leave such a child out,
  so an import reports Completed and writes only the root. `XML011` (`xml-table`) flags a
  staging table (a `...Staging` table with `DefinitionGroup` and `ExecutionId` fields)
  whose alternate key contains `ExecutionId` but not `DefinitionGroup`, which allows one
  staging row per execution and fails every later row with "The record already exists".
  Both are warnings: 106 shipped entities contain the `ENT001` shape and the check cannot
  tell which are defective, so it marks a place to check. `XML011` fires on no shipped
  table; a key of exactly (DefinitionGroup, ExecutionId) is deliberately not flagged,
  because 114 shipped single-row parameter entities use it. The lookup-index
  (`AllowDuplicates`), duplicate child-table and changed-alternate-key traps from the
  issue are not covered.
- **`get_object_info` on a table lists its indexes and relations without the bridge.** On a
  host with only the database (Azure, or a table of a binary ISV model) the answer showed
  fields and methods and said `relations:true` "was NOT applied". `table_relations` was
  filled for every table but never read, and indexes were not stored at all. The index path
  now shows the relation count (the list, with constraints, for `relations:true`) and every
  index with unique, primary and clustered marked, from a new `table_indexes` table. The
  relations work on an existing database; the indexes appear after a re-index (a table
  without stored indexes says so). `relations` is gone from the "not applied" note (#1276).
- **`D365FO_PROJECT_MEMBERSHIP=owner` keeps an object in the project that already owns it.**
  In a solution split into many feature projects, a write to an object referenced by
  another project of the model added a second reference to the active project, and
  agents switched the active project back and forth to avoid it. With `owner`, an
  object referenced by exactly one project stays there and the reply says so; new
  objects, objects no project references and objects in several projects behave as
  before. The default `active` keeps today's behaviour (#1284).
- **A green `build_d365fo_project` reply says what is new: "3 new, 18 known".** A model
  with a stable set of known warnings had every one of them printed again on each build,
  and the agent had to spot the new one among them (#1282). The server now keeps a warning
  baseline per model in `.warning-baseline.json` next to `.last-build.json`, keyed by
  model, element kind, object, member and message (not the line number). From the second
  build on, the reply lists only warnings absent from the baseline and gives the known
  ones as a count with the file path; the warning icon follows the new ones. A full build
  replaces the baseline, an incremental one adds to it. No parameter, nothing to
  configure. The first build of a model behaves as before.
- **`run_bp_check` says what is new since the last run, and can check only what changed.**
  A model with a stable set of known BP findings had all of them printed again on every
  check, about 55 s per whole-model call (#1282). The server now keeps a findings baseline
  per model in the same `.warning-baseline.json`, keyed by rule, element path and message
  (not the position). From the second run on, the reply gives "N new, M known", lists
  only the new findings in full and names the file that holds the known ones; the verdict
  follows the new ones. A whole-model run replaces the baseline, a run on named objects
  adds to it. The same applies to `build_d365fo_project(bpCheck:true)`. Nothing is
  recorded or hidden when an output reports issues the parser cannot read, so a
  finding shape it misses is never counted as known. The first run of a model behaves as
  before. The new option is an entry in the existing `objects` parameter, no new
  parameter: `objects: ["git:origin/main"]` checks only the objects of the model that
  differ from that ref (working tree against the merge base, plus untracked files),
  found by the `Ax*` folder of each changed file. Nothing changed answers at once
  without running xppbp; more than 25 changed objects run as one whole-model check, with
  a note. `bpCheck` on the build has no ref form; call `run_bp_check` for that.
  The schema text grew by about 100 characters, paid for by trimming the tool
  description's example rule codes.
- **The server can create, edit, inspect and delete models.** `d365fo_file(action="create",
  objectType="model-descriptor")` was listed by the tool description and the op-spec index
  and then rejected by the input schema ("Invalid option"), so a new model meant a
  hand-written `Descriptor/<Model>.xml`. It now writes the descriptor and the model folder
  under the custom write root (`ModelStoreFolder` on UDE, `PackagesLocalDirectory`
  otherwise), as a new package or, with `properties.packageName`, inside an existing one.
  The name is checked against every descriptor under every configured root, the Id is one
  no visible descriptor uses, layer and publisher default from the workspace's model, and
  each module reference must name an existing package folder (a self-reference or a
  reference cycle is refused). `dryRun: true` previews, `properties.project` also creates
  a VS project, and `action="undo"` on the descriptor removes a model created in the same
  session. `operation="modify-property"` on a descriptor sets Description, DisplayName,
  Publisher, Layer or Version; Name, ModelModule and Id are refused.
  `action="delete"` removes a model: it takes an explicit name, lists everything with
  a preview unless `dryRun: false` is passed (the default only lists what would go), and is refused while the model holds files or another model references
  its package unless `force: true`; Microsoft models, linked folders and models the
  cross-model guard does not allow are always refused. `get_object_info(objectType="model")`
  describes one model (references, the models referencing it, cycles, object counts,
  projects) and `name="*"` lists all custom models with reference cycles, references to
  missing packages and duplicate Ids. `add-module-reference` now reports a reference that
  closes a cycle. Rename is not offered; `get_knowledge(kind="op-spec", topic="model")` and
  docs/MODEL_LIFECYCLE.md say why and give the contracts.
- **A model the server creates is recorded in the server's `.env`.** The workspace still
  targets the model its project builds, so the cross-model guard would refuse the first
  object written into a new model. Creating a model adds it to `CUSTOM_MODELS` and
  `D365FO_CROSS_MODEL_WRITE_MODELS` in the loaded `.env` and in the running server, and
  deleting or undoing it removes the entries. The reply lists each change. A key set by
  the server's real environment (shell or the MCP client's `env` block) cannot be
  persisted from the server; the change then applies to the session only and the reply
  says so. Review the two lists if you did not expect a model to be writable.
- **The Dataverse sign-in of `run_systest_class` and the UDE deploy now survives a server
  restart on Windows, so a new MCP session renews it silently instead of opening the
  browser.** The token cache was kept in memory only, so every new server process (in most
  clients every new session) opened the Microsoft sign-in page again, and an unattended
  agent, with nobody to complete that page, could not run tests or deploy on a UDE. The
  cache is now also kept in a file encrypted for the current Windows user with DPAPI (the
  protection `az` and `pac` use), through Windows PowerShell, so no native add-on is
  needed. The browser opens only for the first sign-in and when the refresh token has
  expired. PowerShell runs only when the file or the cache changed (about once per session
  and once per token renewal), not on every request. The file is replaced atomically, so
  two servers writing at once never leave a broken file, and a missing, corrupt or foreign
  file just starts an empty cache. The default file is
  `%LOCALAPPDATA%\d365fo-mcp\dataverse-token-cache.bin`. Set
  `D365FO_DATAVERSE_TOKEN_CACHE` to another path, or to `off` to keep the cache in memory
  only as before. Off Windows nothing is persisted and nothing changes.
- **`run_systest_class` on UDE says when the environment was busy with another operation.**
  The environment runs one operation at a time, so a test run sent during a deploy or another
  test run waits behind it, and a slow or timed-out run looked like a fault of the tests. Before
  sending, the tool now reads the operations still in progress from the environment's
  operation history (`msprov_operationhistory`) and, when there are any, the reply says
  `⏳ When this run was sent, the environment was already running Deploy (since 07:29 UTC)`.
  Read-only and best-effort: when the history cannot be read, the run goes ahead without the
  note.
- **`run_systest_class` runs several test classes in one cloud run on UDE** (#1278). The tool
  took one class per call, so an agent checking a change ran a test model class by class. The
  environment runs one test operation at a time and each costs about a minute whatever it
  holds, so those calls queued up: 36 classes took about 40 minutes one by one. On UDE
  `className` now also takes several classes of one model, comma-separated
  (`"ContosoInvoiceTest,ContosoOrderTest"`), and sends all their test methods as one request.
  The same 36 classes and 225 methods then ran in 6 minutes on a UDE environment, every result
  returned. The reply counts the methods, gives one line per class (failing classes first) and
  lists only the methods that failed. A listed class that is not found, abstract or has no
  test method is named and left out instead of failing the call. `testMethod` still needs a
  single class, and classes of different packages are refused, since one run sends one
  module assembly. One class answers exactly as before. On a classic VM nothing changes.
- **`d365fo_file(modify, objectType="report", operation="report-design")` can now edit the
  RDL of an existing report: `reportAction="fix-labels"` and `reportAction="add-column"`.**
  Until now the RDL was off limits, because a malformed RDL builds fine and fails only in
  the SSRS renderer. `fix-labels` rewrites textbox values that are a bare label id
  (`@SYS313987`) to `=Labels!@SYS313987`, the only form that renders as text.
  `add-column` (`fieldName`, optional `datasetName`, optional `promptString` as header
  caption, a label id or plain text) appends a column bound to a dataset field to the
  tablix, cloning the last column's cells so styling matches, and adds the field to the
  RDL's own dataset from the report metadata when only the metadata has it (run
  `refresh-dataset` first for a new temp-table field). Both read the RDL in either
  storage form (the scaffold's CDATA block or the XML-escaped text shipped reports use),
  make targeted edits that keep every other byte, namespace and `rd:` GUID, and run a
  static validator BEFORE writing: well-formed XML, every `Fields!X` resolves to a dataset
  field, every `Parameters!X` to a declared parameter, unique textbox, tablix and group
  names, and every tablix row and column hierarchy matching its column count. A design
  `add-column` does not recognise (column groups, spans, nested or several tablixes
  without `datasetName`, rows that are not header, detail or Sum summary) is refused with
  the reason and the file untouched. This is validation, not rendering: check the layout
  in the Report Designer.

### Changed
- **`trace_d365fo` now tells agents how to analyse a trace a customer recorded in another
  environment, such as production.** The contract and the system prompt described only
  captures made on the VM, and their rule "never copy captures elsewhere" made agents hesitate
  over an `.etl` the user brought in. `analyze` with `file` already read such a trace; a new
  contract rule and a section in docs/TRACE.md now describe the workflow: the customer
  downloads the trace from the D365FO client (without SQL parameter values), you copy it into
  the trace folder, and the agent calls `analyze` with `file`, without `start` and `stop`. They
  also state the limits: the trace usually holds only the recording user's session, not batch
  tasks, and events from a platform version the VM cannot decode are reported as unreadable.
  The customer-data rule now says the agent never copies captures off the VM, while you may
  copy one onto it with the customer's consent.
- **The README is reorganised around what a new user needs first, with a redrawn
  architecture diagram that is readable in GitHub's dark theme.** The old diagram was one
  dense, light-only SVG whose figures had drifted from the server (it still said 20 tools
  and FP000–FP010). `docs/img/architecture.svg` replaces it: larger text, colours that
  follow the viewer's light or dark scheme, and no counts that go stale. The README now
  leads with a four-step *How it works* (index → ground → gate → build) and a Mermaid flow
  of a typical change, gives the three install paths their own headings, adds example
  prompts, lists all 22 tools by area, and folds the form pipeline and the
  local/shared/hybrid deployment choice (now also a diagram) into collapsible sections.
  No setup step changed.
- **Every page under `docs/` has been reworked to the same layout, and the diagrams in
  them now render on GitHub.** The Mermaid diagrams in `ARCHITECTURE.md` broke their
  labels with `\n`, which GitHub's Mermaid prints as a literal `\n`; they are redrawn with
  real line breaks and theme-safe colours. New diagrams show the scenario chooser, the
  hybrid split, the Azure pipelines, path resolution, workspace detection, the grounding
  gates, the prefix rules, the model lifecycle, the AxDB SQL guards, a trace capture, the
  AOS restart and the eval-loop steps. Each page now opens with a breadcrumb, uses GitHub
  callouts for notes and warnings, and ends with next steps; a new `docs/README.md` maps
  every page by audience. Stale statements are corrected: Python is no longer listed as a
  prerequisite (the index uses the built-in `node:sqlite`), the hybrid scenario installs
  from npm instead of a `git clone`, `npx d365fo-mcp update` replaces the manual
  `git pull` / build steps, `read-only` mode is described as hiding the eight local tools
  (not just the write actions), `find_references` is listed among the tools every mode
  publishes, and the form rule range is FP000–FP011. `docs/CONFIGURATION.md` is still
  generated; its header and the value-resolution diagram come from
  `scripts/generate-config-docs.ts`.
- **The README now links to the MIT license file and states how contributions are
  licensed.** The license badge pointed to opensource.org and the *License* section said
  only "MIT", so the `LICENSE` file in the repository root was easy to miss. Both now link
  to `LICENSE`, and the section says that pull requests are accepted under the same MIT
  License.
- **The agent instructions now carry four scope rules, so an agent asks before guessing,
  keeps changes small and does not rewrite code next to the change.**
  `xpp_system_instructions` and `.github/copilot-instructions.md` (the file users copy into
  their workspace) get a *Scope discipline* section: name the readings of an ambiguous
  request instead of picking one silently, add nothing that was not asked for, leave
  adjacent code alone and mention unrelated problems instead of fixing them, and state how
  the result will be verified before writing it. They apply to every MCP client (GitHub
  Copilot, Claude Code). Re-copy the instruction file into your workspace to get them.
- **`build_d365fo_project(deploy: true)` on a UDE now picks its database sync from what
  changed.** It used to deploy a Dev package with no sync unless `dbSync` was given, so the
  agent had to guess: no sync after a table change left the change out of the environment,
  a full sync (~20 min) after a class-only change wasted the time. Without `dbSync` the
  server now compares the package's tables, views, data entities, EDTs, enums and their
  extensions with the last deployment it made with a sync to the same environment: nothing
  newer deploys without a sync, anything newer (or no known earlier synced deployment, for
  example the first deploy from this machine) deploys as a Release package with a full
  sync. A deployment cannot sync a table list, so "changed tables" also means a full sync.
  The reply says which scope was chosen and why; `dbSync: true` or `false` still wins. The
  last-sync times are kept in `~/.d365fo-mcp/ude-sync-state.json`. Part of #1283; the
  environment status in `get_workspace_info` is not done yet.

### Fixed
- **A `tags` value on a query is written where the platform reads it.** `tags` on an `AxQuery`
  was placed alphabetically, after `AllowCrossCompany`, `Interactive`, `QueryType` or
  `UserUpdate` when the query has one of them. The platform serialises a query's `<Tags>`
  right after `SourceCode`, before those properties (all 5 shipped queries that carry a tag),
  and a property out of serialised order is dropped without a word, so the call reported the
  tag as applied while the file could lose it. `<Tags>` now goes right after `SourceCode`.
  Other object types are unchanged. All 5 shipped queries with a tag now reproduce byte for
  byte when their tag is removed and set again.
- **`remove-field` on a data entity also removes the field's entry in the view's data-source
  field list.** It took out the entity field only and left the matching
  `AxQuerySimpleDataSourceField` under `ViewMetadata`, so the build failed with "Field 'X' does
  not exist" and a second call said the field was not found. It now removes the entity field and
  the data-source entry of the column it read (in `dataSourceName` only, if given), unless
  another entity field still reads that column; an unmapped or computed field has no entry.
  When only a leftover entry remains, the call removes entries named after the field in every
  data source and says the field was already removed; with nothing left it reports "not
  found". Fields still named by keys, field groups, ranges or mappings are listed in the reply.
- **`labels` `action=create` with `addToProject=true` no longer fails with `EISDIR` when the
  project path auto-detects to a folder.** A path that is not a `.rnrproj` file is now searched
  for the model's project; if none is found the label is still created and the reply says the
  project was not updated.
- **Creating a model on UDE no longer narrows every later `custom` refresh to that model**
  (#1310). `d365fo_file(action="create", objectType="model-descriptor")` wrote the new model
  into `CUSTOM_MODELS`; on UDE an empty list means "every model under the custom root", while a
  non-empty one is read by the extract and rebuild as their whole scope, so changes to all other
  custom models silently stopped reaching the index. With an empty list and the model under the
  custom root, the create now leaves `CUSTOM_MODELS` alone, and at start-up the server
  classifies every model under the UDE custom root as custom while the list is empty (like
  the extract does), so the new model stays writable after a restart. A hand-written list is
  unchanged. The create also no longer creates a `.env` the server did not read, which a
  JSON-only instance would have shared with every other instance on the install.
- **`generate_object` pattern `feature-class` produces a feature class that compiles.** The
  template used a `[FeatureClassAttribute]` that does not exist, static members, a
  `description()` that is not part of `IFeatureMetadata`, a `module()` returning a label,
  and `isFeatureEnabled(classStr(...))`; it had no `canDisable()` or `learnMoreUrl()`. It
  now has the shape of the `L2-feature-management-flight` golden and the shipped feature
  classes: `[ExportAttribute(identifierStr(...IFeatureMetadata))]` and
  `implements IFeatureMetadata`, a singleton (`TypeNew` + `instance()`), the six interface
  members as `[Hookable(false)]` instance methods, and a static `isEnabled()` that passes
  `instance()` to `FeatureStateProvider::isFeatureEnabled`. The `feature-management`
  knowledge example gains the `learnMoreUrl()` it was missing.
- **`get_object_info(objectType:"enum")` lists the values of an enum in a binary ISV
  model.** Without the bridge it answered `Enum "X" not found` for an enum imported with
  `npm run extract-binary-models`: the reader only understood AxEnum XML, and a binary enum
  has none (its row's path is `binary-isv://<Model>/AxEnum/<Name>`). The importer now
  renders the enum's values and labels as AxEnum XML, so the extracted JSON and the index's
  stored copy (`object_source`) both carry them, and a deployment that serves from the
  database alone answers too. The reply carries the "Binary ISV, signatures only" notice
  and leaves out "Use Enum Value", which a compiled model's dump does not know. If neither
  copy is on the host (an index built before this change, JSON removed), the reply says the
  enum is in binary model M and its values are not available here, instead of "not found".
  Re-run `npm run extract-binary-models` and re-index to get the values. (#1275)
- **Binary ISV classes show `[ExtensionOf(tableStr(X))]` instead of `[ExtensionOf(tableStr)]`.**
  The binary model extractor stored each attribute argument as the intrinsic's bare name, so
  the class and method documentation lost the target (and a `[SubscribesTo(classStr(X),
  delegateStr(X, d))]` lost both). It now dumps the whole expression. Re-run the extractor to
  get it for existing imports; until then the class description restores the target of an
  `[ExtensionOf]` from the declaration. (#1277)
- **`modify-property` now sets a property on an extensible form control.** A control without
  `i:type` (one that carries a `<FormControlExtension>`) was refused with "has no i:type, so
  it is not in the element-order census", so `Visible`, `Width` or `AutoDeclaration` had to
  be edited by hand. A census of the 5,039 such controls in the shipped AOT shows only 13
  children ever occur (`Name`, `AllowEdit`, `AutoDeclaration`, `ConfigurationKey`,
  `EnableFormRef`, `Enabled`, `Height`, `HeightMode`, `Skip`, `Visible`, `Width`, `WidthMode`,
  `FormControlExtension`) and never in conflicting order, so those are now written in that
  order. `HelpText` and `Label` never occur on an extensible control and are still refused;
  an untyped control without `<FormControlExtension>` is refused as before (#1286).
- **`run_systest_class` finds a test class in another model when no model was named.** The
  tool looked for the class only in the workspace model, while test classes usually live in a
  test model of their own, so the call failed with "was not found in model …" and the agent
  had to guess the model and call again. When `modelName` is omitted and the class is not in
  the workspace model, the class is now looked up in the symbol index, run from the model the
  index names, and the reply says so. A model the caller names is still the only one searched.
- **`d365fo_file(action="project", operation="remove-object")` now unregisters label
  files.** For `objectType: "label-file"` it answered "label-file removal is not
  supported", so moving a feature's objects to another project of the model removed
  every object except its label files. It now removes, per language, the
  `AxLabelFile\<id>_<lang>` descriptor entry and its `<id>.<lang>.label.txt` resource
  entry that `add-object` writes: every language the project lists, or only those in
  `languages[]`. The same rules as for other object types apply: a language no other
  project of the model lists is refused without `allowOrphan: true`, a label file the
  project does not list reports "not in the project", and the files on disk are never
  touched.
- **Adding an object to a project or removing it now changes only that object's lines
  in the `.rnrproj`.** The project file was parsed with xml2js and written back whole
  with its Builder. #1197 restored the BOM and CRLF, but everything else was serialised
  again: `<TargetFrameworkProfile />` and every `<Folder Include="…" />` lost the space
  before `/>`, a multi-line value such as `<Company>` came back with `&#xD;` entities,
  and attributes were laid out the builder's way. A pull request that added one object
  showed the whole project file as changed. Create, modify, delete, undo and label-file
  writes now edit the text: the `<Content>` (and, when needed, `<Folder>`) item is
  inserted into the existing item group with the indentation and line ending of its
  neighbours, sorted by Include as Visual Studio's MSBuild `AddItem` does, and a
  removal takes out exactly the item's lines (and an item group it leaves empty). Every
  other byte stays as it was, and adding an object that is already listed writes
  nothing. A folder item written without its trailing backslash (`<Folder
  Include="Classes" />`, as a hand edit leaves it) now counts as that folder, so a second
  `Classes\` entry is no longer added next to it. A project written by an earlier
  version keeps the builder's layout until it is saved again in Visual Studio.
- **A scaffolded report's page-header title now renders its label text instead of the raw
  id.** `generate_object` wrote the title as `<Value>@SYS313987</Value>`; shipped reports
  write `=Labels!@SYS313987`, and a bare id is not label-resolved at deploy. New scaffolds
  emit the `=Labels!` form. Existing reports: run `report-design` with
  `reportAction="fix-labels"`.
- **`get_object_info` on a table or an EDT of a binary ISV model says that the model is
  compiled only, as it already did for a class.** Without the bridge, a class of a model
  imported with `npm run extract-binary-models` was shown with "🔒 Binary ISV, signatures
  only", but a table of the same model was shown like any table, so its missing method
  bodies read like a gap in the index, and an EDT the same. The table and EDT reads from the
  symbol index now print the same notice when the object's index row has a `binary-isv://`
  path; objects of source models are shown as before.
- **`extension_info(mode="coc")` marks the extension classes of a binary ISV model.** The
  wrappers of a model imported with `npm run extract-binary-models` were listed with their
  wrapped methods, but nothing said that they are compiled only, so a caller could go
  looking for their source. Each such class is now listed as
  `(<model>, binary ISV, signatures only)`, with one line under the list saying that no
  X++ source exists for them and that `get_object_info` gives their signatures. This holds
  whether the answer comes from the bridge, the xref SQLite file
  (`D365FO_XREF_SQLITE_PATH`) or the symbol index; a class counts as binary when its
  symbol index row has a `binary-isv://` path.
- **The string size of an EDT from a binary ISV model is shown as an integer, not as
  "15.0".** `npm run extract-binary-models` wrote the dump's `StringSize` into the EDT's JSON
  as a number; the index build bound it to the text column `edt_metadata.string_size`, and
  SQLite stored the number as `15.0`. The EDT read, the EDT hierarchy and the string size
  after a table field printed that text. The importer now writes the size as text, as
  `extract-metadata` does, the index build stores a whole-number string size, database
  string size or display length as integer text whatever the JSON holds, and the readers
  show a `15.0` already in an index as `15`. Rebuilding the database corrects the stored
  values; no re-import is needed.
- **`get_object_info` with a `methodOffset` past the last method says so, instead of
  "showing 1000–14".** The method list heading computed its range whatever the offset, so
  `methodOffset: 999` on a class with 14 methods printed "Methods (14 total, showing
  1000–14)" and an empty list. The class and table reads, from the bridge and from the
  symbol index, now print "Methods (14 total)" and a line saying that the offset is past the
  end, how many methods there are and which `methodOffset` gives the first and the last
  page. A valid offset is paged as before.
- **`get_object_info(include:"xml")` says that an object of a binary ISV model has no XML,
  instead of sending the caller in a circle.** A model imported with
  `npm run extract-binary-models` ships compiled only, so its objects have no file. The
  reader answered "the index has it in "<model>" — retry with options.modelName", and the
  retry answered "No model in the symbol index holds a class of that name … or the object
  does not exist yet", for an object `get_object_info` had just described. It now answers,
  for any object type, that the object is in the binary ISV model (compiled only,
  signatures only), that no XML or X++ source exists and that `get_object_info` without
  `include:"xml"` gives its signatures, and names its `binary-isv://` path. Separately,
  when the index lists the object only in the model passed as `options.modelName` but its
  file is missing, the answer no longer claims that no model holds it: it says the index
  row is stale or the host has only the database. Objects with a file are read as before.
- **`d365fo_file(action="project", operation="create")` creates a project for a custom
  model in the UDE custom metadata folder without the model being listed anywhere.**
  A model with no project yet that was not the configured model, not in `CUSTOM_MODELS`
  and did not start with `EXTENSION_PREFIX` (a new TEST model, say) was refused as
  "looks like a standard Microsoft model", although its package sat in the XPP config's
  `ModelStoreFolder` (the custom packages path), not in the Microsoft `FrameworkDirectory`.
  On a UDE whose two folders are separate, a model whose package or descriptor is in the
  custom folder now counts as custom for project creation. On a classic VM, where custom
  and Microsoft packages share `PackagesLocalDirectory`, location proves nothing and the
  check is unchanged. Only project creation reads the location: the classifier behind
  the cross-model write guard and the other write refusals is untouched.
- **`d365fo_file(action="modify")` no longer reports a successful `modify-property` as
  failed when the value is the property's default or a `true`/`false` NoYes.** The
  post-write check looked for the literal `<Name>value</Name>` in the file. The metadata
  serializer writes no element for a default value (a data entity's `EntityCategory=Master`,
  `SupportsSetBasedSqlOperations=No`, a table's `CacheLookup=None`) and spells NoYes as
  Yes/No, so `entityCategory=Master` or `supportsSetBasedSqlOperations=true` ended in
  "❌ Verification: … is NOT in the file … Treat this write as failed" after a write that
  had worked. The check now accepts Yes/No for `true`/`false`, and accepts an absent
  top-level element when the value is the serializer's default for that object type
  (AxTable and AxDataEntityView, measured by reflection on the metamodel and over the
  5,887 shipped data entities). A non-default value that is missing, or an element present
  with another value, is still reported.
- **`validate_code` no longer warns BP002 about `doInsert()`, `doUpdate()` or `doDelete()`
  in a SysTest test class.** A test sets up its fixtures with the do* variants on purpose,
  so the table's own insert/update/delete logic does not run, and 82 of the 359 shipped
  test classes do it. The rule was a plain regex and warned on every one. It now stays
  quiet when the code carries `[SysTestMethod]` or declares `extends SysTestCase`, or when
  the symbol index shows that the declared class, its base or the class named in
  `context` derives from SysTestCase (most shipped test classes reach it through a base
  such as a module's own test case). Production code is still warned, including a class
  with "Test" in its name: no name heuristic is used.

## [1.24.0] — 2026-11-12

### Added
- **`validate_code(mode="references")` checks what a Chain of Command wrapper, an event
  handler or a call binds to, not only that the name exists** (#1225). After an ISV or
  platform update, a wrapper or handler written against the old version broke only at the
  next build, and an agent writing a wrapper from memory got the same failures. The check
  now reads the indexed declaration and reports three new kinds:
  `coc-target` (the wrapped method is on no type in the `extends` chain and is not a kernel
  method, or it is private, `final` without `[Wrappable]`, public with
  `[Wrappable(false)]` or `[Hookable(false)]`, or the wrapper differs in parameter count,
  `static` or an inconvertible parameter or return type), `handler-target` (a
  `[SubscribesTo]` delegate that does not exist, is an ordinary method, is static but
  named with `delegateStr`, or whose parameters the handler does not repeat, and a pre- or
  post-handler on a `[Hookable(false)]` method or on a private one without
  `[Hookable(true)]`) and `obsolete-method` (a call to a method marked `[SysObsolete]`: an
  error when its isError argument is true, a warning otherwise or when the calling code is
  obsolete itself). Each error is a case the compiler rejects, confirmed by compiling it;
  what the compiler accepts is at most a warning (a parameter typed with another EDT, a
  protected method with `[Wrappable(false)]`). Run over every wrapper and handler Microsoft
  ships (5,758 files), the checks raise no error. They stay silent when the index cannot
  answer: a form's delegates, an owner whose base class is not indexed, or a method an
  extension adds. The same checks run in the `GROUNDING_ENFORCE` write gate, so an error
  there blocks the write.
- **`validate_code(mode="references")` checks the member of `methodStr`, `staticMethodStr`,
  `tableMethodStr`, `tableStaticMethodStr`, `delegateStr` and `staticDelegateStr` the way
  the compiler does** (#1270). Only `methodStr`/`staticMethodStr` were checked, and they
  accepted a method found on any base class, on a table or on a form. The compiler wants the
  member declared on the named type itself (an extension class's methods count, inherited
  ones and kernel table methods the table does not override do not), of the matching kind,
  and `methodStr` only takes a class. A member nobody declares, or only a base class
  declares, is now an `unknown-method` error that names the declaring type. The new
  `wrong-member-kind` error covers a static member through `methodStr`, `tableMethodStr` or
  `delegateStr`, an instance member through their `static…` twins, an ordinary method
  through `delegateStr`, and a table or form in `methodStr`, and names the intrinsic to use.
  Form members, views, maps and data entities, field groups and indexes are not checked:
  the index does not hold them. Over the 38,060 uses in shipped code the check raises no
  error.
- **`index.storeObjectSource` turns off the copy of every object's XML in the index.** Since
  1.23.0 the extraction writes each object's original XML into its JSON as `raw`, and the
  build stores it gzipped in `object_source`, so a server without the AOT files (a shared or
  Azure deployment) can still read objects. A server with the metadata folders on disk reads
  the files and never uses the copy, which costs about 2 GB of extracted JSON and 0.4 GB of
  database per full standard + custom index. Set `index.storeObjectSource` to `false`
  (`STORE_OBJECT_SOURCE=false`) to skip both: the extraction leaves `raw` out (enums keep
  theirs, it is their whole record), and neither the build nor `update_symbol_index` writes
  `object_source` rows. The default, `true`, keeps today's behaviour. It takes effect at the
  next index build; run a full rebuild (`extractMode` `all`) to remove copies already stored.
- **`d365fo_file(action="modify", operation="modify-property")` sets OperationalDomain and
  SubscriberAccessLevel on existing tables and menu items.** Menu items had no writer for
  either (the bridge's setter has no case for them), and SubscriberAccessLevel holds child
  elements no scalar writer can express, so the BP warnings on existing objects could not
  be fixed with the tool. Both are now written on the XML for `table`,
  `menu-item-action`, `menu-item-display` and `menu-item-output`, in canonical element
  order, replacing an existing element. SubscriberAccessLevel takes `NoAccess`, `Read`,
  `All`, `None` or an explicit `Read=Allow,Create=Deny` list (`All` is new). The reply
  names the value xppbp expects when the one written differs: SubscriberAccessLevel on
  tables and on menu items that open a class, OperationalDomain on tables only (for menu
  items xppbp requires one but names no value). A menu item on a form or report gets no
  hint: xppbp decides from its data sources (all TempDB gives Local and No Access). The after-write check reads SubscriberAccessLevel's child elements, so a correct
  write is no longer reported as "NOT in the file".
- **`add-relation` takes `relationOnDelete` and sets OnDelete on a relation that already
  exists, on a table or a table extension.** BPCheckMissingDeleteActions on an existing
  relation had no fix: add-relation had no OnDelete parameter and add-delete-action is
  table-only. `relationOnDelete` (None, Restricted, Cascade, CascadeRestricted) is written
  after Cardinality and before RelatedTable, as in shipped metadata. When the relation
  exists only its OnDelete changes. A new relation gets it after the add.
- **New table fields get the EDT or base enum they need, created first.** A field with only
  a primitive type drew BPErrorTableFieldNotDefinedUsingType, and a field naming an EDT or
  enum that did not exist failed the build (the scaffold refused it). `d365fo_file` create
  of a table, `add-field` on a table or table extension (single or in `operations[]`) and
  `generate_object` scaffold of a table now create the missing EDT (base type from the
  field, or implied by its name, with its label and string size) or enum (values from
  `enumValues` / `fieldEnumValues`, each labelled). A primitive-only field reuses the EDT of
  its name and base type or gets a new one named after the field. An Int64 `…RecId` EDT
  extends RefRecId. The type takes the field's label and the field drops its copy
  (BPErrorFieldLabelIsCopyOf…). The reply lists every type created. `autoCorrect=false`
  writes the fields as passed. Nothing is created when the symbol index cannot be read.
- **`run_bp_check` (and `build_d365fo_project` with `bpCheck: true`) reports the
  OperationalDomain and SubscriberAccessLevel warnings the Azure DevOps build reports.** The
  build pipeline restores newer Microsoft build packages whose BP rules check both properties
  on tables and menu items. The xppbp on a UDE has no such rule, so a clean local check met
  them for the first time in the pull request build. The check now adds them, with the
  pipeline's monikers and messages, under a "Reproduced pipeline rules (not reported by this
  xppbp)" heading, as detail lines the findings section and the build summary count. They
  are added only when xppbp reported none of them and its rule assemblies (`bin\BPExtensions`)
  do not name them, so a platform that ships the real rules keeps its own answer. A whole-model
  run checks every table and menu item of the model, a targeted run only a requested table or
  menu item. A finding in the model's suppression list is left out, as the pipeline leaves it
  out. Checked against an ISV model's pipeline log: 646 of 646 warnings, same object, rule and
  message, none extra.
- **Label false positives are marked.** A `BPErrorUnknownLabel` for a label that exists in the
  model's label files, and a `BPUnusedStrFmtArgument` in the same method on a placeholder that
  label has, get a "Likely label false positives" note. xppbp reports them when it cannot read
  the compiled label assembly, so the note tells the caller not to create the label again.
- **`run_systest_class` runs tests on UDE, in the environment's cloud runtime.** A UDE
  machine has no local AOS, so SysTestConsole cannot run there; the tool now sends the
  tests where Visual Studio sends them, through the Dataverse environment the UDE belongs
  to. It reads the test methods from the class (and from base classes in the same model),
  uploads a test request naming the built module assembly, starts the run, waits for it
  and reports per method from the `.trx` it gets back, which it also saves. Tests run
  against the code DEPLOYED to the environment, and the reply says so. `testMethod` now
  runs that one method alone (`Class::method` is accepted too); `[SysTestInactiveTest]`
  methods are reported as skipped, and a requested method that gets no result counts as
  failed. Set the new `environment.dataverseUrl` (`D365FO_DATAVERSE_URL`) to the Dataverse
  URL (not the Finance and Operations one; `pac org list` shows it). The first run in a
  server process opens a sign-in page in the browser, and calls running at the same time
  share it; tokens are kept in memory only. Tenants that block Microsoft's sample
  Dataverse client can set `environment.dataverseClientId`, and guests
  `environment.dataverseTenant`. `setup` asks for the URL on UDE.
- **`build_d365fo_project(deploy: true)` deploys the built model to its UDE environment,
  so `run_systest_class` tests the new code.** Tests on UDE run against the code deployed
  to the cloud runtime, and until now only Visual Studio could deploy it. After a
  successful build the tool now deploys the package that holds the model, and only that
  package, through the same Power Platform Tools library Visual Studio uses. It signs in
  with the server's own Dataverse token, so there is no second sign-in. By default it
  deploys a Dev package without a database sync (about 3 minutes). With `dbSync` as well,
  it deploys a Release package with a full sync in the environment (about 20 minutes),
  which a table, view, data entity, enum or EDT change needs; together with `deploy`,
  `dbSync` runs in the environment instead of a local SyncEngine. Success is read from
  the environment's status lines, and a failed deployment makes the result an error
  while the build verdict stands. A deploy that cannot happen (not a UDE, no
  `environment.dataverseUrl`, a failed sign-in, or `restartAos` given as well) is refused
  before anything is compiled. Needs Power Platform Tools for Visual Studio (a UDE
  prerequisite) and Windows PowerShell 5.1. The library is undocumented: when an update
  changes it, the tool says which members are missing and uploads nothing. The system
  prompt and `copilot-instructions.md` now tell agents to deploy before running changed
  tests on UDE, and to announce a full sync. The `run_systest_class` replies about
  undeployed code point to `deploy: true`. On UDE, `doctor` reports whether Power
  Platform Tools is installed, so a missing prerequisite shows up before the first
  deployment fails. To keep the tool list's size, the descriptions of `wait` and
  `waitTimeoutMs` are shorter; what they mean is unchanged.
- **Binary-only ISV models are indexed (signatures only).** A model shipped as compiled
  output (`bin\*.netmodule`, no `AxClass`/`AxForm` XML) used to yield nothing: `search`,
  `get_object_info`, `labels`, `security_info` and `validate_code(mode="references")` knew
  none of its classes, so every call into the ISV came back `unknown-type` and agents
  invented members. The new `BinaryModelExtractor` (net48, Windows) reads such models through
  `CreateRuntimeProvider` and `npm run extract-binary-models` imports them: classes, tables,
  EDTs and enums as signatures (X++ types, defaults, modifiers, attributes), forms, queries,
  views, data entities, maps, menu items, security and extensions through the stock
  `extract-metadata` parsers, label texts from the `Resources` satellite assemblies, and the
  compiler's chain-of-command record, so `extension_info(mode="coc")` lists wraps of binary
  extension classes. No method body or source is stored; entries say "binary ISV, signatures
  only". The import refuses a model whose references mostly do not resolve against the
  platform it was read with (`--force` overrides). `build-database` also indexes label texts
  found under `<METADATA_PATH>/<Model>/AxLabelFile`. `BinaryModelExtractor --models` takes
  names and masks by module or display name (`Contoso*,!ContosoDemo*`); `--no-aot` skips the
  object XML and labels when only signatures are needed; `--kernel` also dumps the platform
  kernel (`Common`, `xRecord`, `Object`, ...) as the model `Kernel`. See docs/BINARY_ISV_MODELS.md.
- **`d365fo_file(action="modify")` changes the duties and privileges of roles and duties.**
  After `create` nothing could change these lists: the only way was
  `create(overwrite=true)` with the complete list or hand-written XML, and
  `security-role-extension` and `security-duty-extension` were not modifiable at all. The
  new operations are `add-duty` / `remove-duty` (`dutyName`; on `security-role` and
  `security-role-extension`) and `add-privilege` / `remove-privilege` (`privilegeName`; on
  those and on `security-duty` and `security-duty-extension`). They take one name each, so
  several go in `operations[]`. An add appends to the list, and a reference already there
  is skipped and reported (names compare case-insensitively). A name the symbol index
  knows only as the other kind is refused with the operation to use; an unknown name is
  warned about and still written, and on an index with no such objects (a write-only
  companion) the reply says it could not check. An add on an extension warns when the base
  role or duty already holds the reference. A remove collapses an emptied list to
  `<Duties />` / `<Privileges />`, answers a name that is not there with the list that is,
  and refuses a name listed twice. A modify of a missing role or duty extension whose
  standard base is in the index now offers the one `create` call that does it, and the
  refusal to modify a standard role or duty names the extension types.
- **`modify-field` turns a data entity's mapped field into a computed field.**
  `computedFieldMethod` rewrites the entity's own mapped field as
  `AxDataEntityViewUnmappedField<Type>` (type, EDT and enum read from the source
  table field; system fields such as `CreatedDateTime` known without it) and writes
  its static method in the same edit: `sourceCode` when given, an existing method of
  that name, or a generated `SysComputedColumn::returnField` over the field it was
  mapped to. A key field is refused. This used to take a rewrite of the whole entity
  with `create` + `overwrite`.
- **`move-control` and `wrap-controls` on a form.** Converting a form to a standard
  pattern changes its nesting: fields go into a FieldsFieldGroups group, groups become
  FastTab pages of a Tab, a grid moves under a TabPage. No operation changed a
  control's parent, so the whole form was rewritten through `create` + `overwrite`.
  `move-control` moves an existing control, with its subtree, under another parent at a
  position. `wrap-controls` puts existing controls of one parent into a new Group, TabPage
  or Tab with Pattern (PatternVersion defaults to the newest the catalogue knows), Caption
  and Style, written in the shipped element order (a property the type never carries is
  refused). Moved controls keep their XML byte for byte, only re-indented. The design's
  own Pattern and PatternVersion are set with `modify-property`.
- **Form pattern oracles.** `npm run catalog:form-patterns` regenerates the platform
  definitions and property defaults from a local D365FO install.
  `npm run oracle:form-patterns -- verdicts` runs the platform's `PatternAnalyzer`
  (Windows, read only) over `tests/fixtures/formPatterns` and records its verdicts,
  which `tests/validation/platformPatternMatcher.test.ts` holds the validator to in
  CI. `npm run oracle:form-sweep` validates every shipped form and fails on any
  error.
- **`add-control` writes reference groups, and picks one for a surrogate foreign key as the
  form designer does.** `controlType="ReferenceGroup"` was not supported: on a form
  extension it came out as a String control (see Fixed). It now writes an
  `AxFormReferenceGroupControl` bound the way Visual Studio saves one: `<DataSource>`, the
  field from `controlDataField` as `<ReferenceField>` (a reference group has no
  `DataField`), and an empty `<Controls />`. On a plain form the bridge creates the control
  and `ReferenceField` is then written into the saved file. Without a `controlType`, a field
  dropped onto a form in Visual Studio as a reference group now gets one too: an Int64 field
  whose EDT derives from RefRecId and that relates to RecId of a table with a replacement key
  (e.g. `SalesTable.WorkerSalesTaker` → `HcmWorker`), through a table relation (also one
  in a table extension) or the EDT's `ReferenceTable`. The tables and EDTs are read from
  every package folder when the index has no path to them, so this works on a write-only
  companion too. The reply says why. When the related
  table has no replacement key the field stays an Int64 control, and the reply says how to
  ask for a reference group anyway. An explicit `controlType` always wins (`Int64` for a
  plain control). Set `ReplacementFieldGroup` afterwards with `modify-property`.
- **`modify-property` with `dataSourceName` sets JoinSource, LinkType, AllowEdit and the
  other properties of a form data source that already exists.** Join properties could be
  given only while a data source was added with `add-data-source`, and the others not at
  all, so an existing data source was edited in the form XML by hand. On `form` and
  `form-extension`, pass `dataSourceName` with `propertyPath` = `JoinSource`, `LinkType`,
  a Yes/No property (`AllowCreate`, `AllowDelete`, `AllowEdit`, `AllowCheck`,
  `AutoNotify`, `AutoQuery`, `AutoSearch`, `CrossCompanyAutoQuery`, `DelayActive`,
  `OnlyFetchActive`, `InsertAtEnd`, `InsertIfEmpty`), `Index`, `MaxAccessRight` or
  `StartPosition`. An existing element is replaced where it stands, a missing one is
  inserted in the platform's element order, and an empty value removes it. That order is
  not alphabetical. It was measured on Microsoft standard forms (13,234 data sources, no
  pair of elements in both orders), because the platform drops an element written out of
  order. A JoinSource that is not a data source of the form is refused, and so is a
  LinkType outside InnerJoin, OuterJoin, ExistJoin, NotExistJoin, Delayed, Active and
  Passive. Yes/No properties take Yes or No. InsertIfEmpty=Yes removes the element, as
  Yes is its default. On a form extension a JoinSource that is not in the extension is
  written with a note, because it must be a data source of the base form. CounterField,
  ValidTimeStateAutoQuery, ValidTimeStateUpdate, OptionalRecordMode and MaxRecordsToLoad
  are too rare to place with certainty and are refused with the supported list (#1161).
- **`add-method` with `methodName="Control.method"` adds an override on a form control.**
  On `objectType="form"` a dotted name worked for data sources (`DS.method`,
  `DS.Field.method`) and for a control override that already existed, but a new one such
  as `OkButton.clicked` became a form method literally named "OkButton.clicked", which
  does not compile. A new control override is now written by this server into the
  control's holder under `<SourceCode><DataControls>`, typed like the design control,
  where the designer keeps it and where `replace-code` already looks for it. The source
  gets the same doc comment and indentation pass as every other `add-method`. Data source
  names and overrides that already exist go to the bridge as before. A first segment that
  is neither a data source nor a control of the form is refused with the close control
  names, and nothing is written (#1161).
- **`d365fo_file` create and modify now warn when something you asked for is not in the
  saved file.** A write could answer ✅ while the platform or a writer dropped part of the
  request, for example a field or method the reply said was added, or a data entity's
  staging table. That surfaced much later as a build or data-management error naming
  something else. After a successful write the tool now reads the file back and compares
  it with the request, with no bridge round trip and for every object type, including data
  entities and their extensions, which had no read-back before. Modify checks
  `add-field`, `add-method`, `add-index`, `add-field-group`, `add-relation` and
  `add-enum-value` (the named child must be there), their `remove-` counterparts (it must
  be gone) and `modify-property` (a top-level property must hold the value). Create checks
  the scalar `properties` you passed on every type except tables, which keep their own
  reconciliation. A miss is listed in one `⚠️ Read-back` block at the end of the reply. The
  write is not rolled back and the call is still a success, so re-read the object and
  apply the listed item again. The check only reports what is certain: a property the
  serializer may omit as a default, a label given as text, a form control property and a
  control or data source method are not compared. Nothing to configure. (#1161)
- **A data entity created with `dataManagementEnabled=true` gets its staging table.**
  `d365fo_file(action="create", objectType="data-entity")` wrote
  `<DataManagementStagingTable>` and no table, so the next build failed with a missing
  table and the reply could only warn. The create now writes the table in the same model
  and project, in the shape of shipped staging tables such as
  `CustCustomerGroupEntityStaging`: a regular table with TableGroup Staging, the DMF fields
  DefinitionGroup, ExecutionId, IsSelected and TransferStatus, one field per public entity
  field, the alternate-key index StagingIdx on DefinitionGroup, ExecutionId and the entity
  key, and the relation DataEntity. Each field takes the EDT or enum of the table field it
  maps to, read from that table's file or from the symbol index. A type is never guessed:
  a field that cannot be resolved is left out and named in the reply, to add with
  `add-field`. A table of that name that already exists is left as is. `autoCorrect=false`
  keeps the create to the entity, with the old warning. `undo_last_modification` tracks
  the table like any other created file. Fields and relations marked
  `IsSystemGenerated=Yes` no longer get an EDT relation or `OnDelete=Restricted` from the
  table best-practice defaults, because shipped staging tables carry neither. The
  `data-entity-staging` template of `generate_object` said TempDB and TableGroup Main and
  now describes the same shape. Not compiled against a D365FO environment yet, so build
  the model after the first use (#1161).
- **`get_object_info` for `menu` and `menu-extension`.** It had neither type, so an agent
  placing an item had no tool to find a submenu: on a dev VM it grepped
  PackagesLocalDirectory for the menu XML and read it raw. `objectType="menu"` renders the
  menu as a tree of submenus (with label) and items (with their menu item and kind), with a
  count, and a line per extension of the menu: how many items it adds and which submenus,
  under which parent. `{"submenusOnly": true}` gives the submenu tree alone with an item
  count each. `objectType="menu-extension"` takes a full extension name (that one) or a
  base menu name (all of them) and lists each entry under its parent, with its position,
  nested items and the customizations of base elements. Both read through the index, the
  configured model and then every package folder, so a write-only companion reads standard
  menus too; `{"include": "xml"}` falls back to the package folders for both types as well.
  A read-only server reads only the files its index points to and still finds on its disk
  (some models' source, not the standard packages), and its index keeps no menu XML. When
  it cannot read a menu it says so, lists the extensions of the menu the index knows by
  name and model, and points to the local companion, instead of "not found" with search
  advice. Extensions the index knows but whose file was not read are counted in the
  heading ("5 of 7 read") and listed by name and model above the rendered ones, so a
  partial list does not read as the whole one.

### Changed
- **The server opens one read connection to the index instead of three, with a 128 MB
  page cache, and no longer opens label read connections it never used.** Reads run one
  at a time (the SQLite driver is synchronous and tools run on the main thread), so three
  round-robin connections gave no concurrency, only three 32 MB caches, statement caches
  and full-text states for the same work. The index file is larger than the memory-mapped
  window, so scans depend on that cache: the same scan took 630 to 910 ms with 32 MB and
  100 to 130 ms with 256 MB. Three label connections with a 512 MiB mapping each were
  opened beside them and nothing read from them. The default of `READ_POOL_SIZE`
  (`server.readPoolSize`) changes from 3 to 1. If you set it yourself it still opens that
  many connections, and the 128 MB is now split between them (never less than 32 MB
  each). Remove the setting to get the single connection.
- **A successful `d365fo_file` create or modify reply drops the confirmations that were
  the same on every call.** The reply holds the headline, the path and what varies with
  the call (warnings, refusals, a skip and its reason, a project the object is missing
  from, BP defaults the bridge chose, an unapplied property, a failed index update).
  Removed from every success: `✅ Verified: on disk (N bytes), referenced by the
  .rnrproj.`, `🔎 Symbol index updated in place — no update_symbol_index call needed.`,
  the `🔧 API: ✅ … via <Api>` line, and the `via IMetadataProvider.Create()` / `applied
  via IMetadataProvider.Update()` / `applied via this server's XML writer` tail of the
  headline. A `File: <path>` inside a writer message is dropped when the reply already
  prints that path. The closing `Next: build_d365fo_project(bpCheck:true)…` line and the
  batch-edit hint (`Further edits … go in ONE call…` after a create, `More edits …? Send
  them together…` after a single modify) stay, and a batch (`operations[]`) keeps its
  one `Next:` line: each was added against a measured round-trip pattern (single-op
  modify chains, and `verify_d365fo_project` / `run_bp_check` calls right after writes
  that had verified themselves). After a skipped modify the `Next:` line and the hint
  are no longer printed, since nothing was written. Nothing to change on the caller's
  side: a write that needs attention still says so.
- **`build_d365fo_project` and `run_systest_class` are no longer marked as closed-world
  tools.** Both reach the UDE environment's cloud runtime (a deployment, tests in the
  cloud), so their annotations drop `openWorldHint: false` and fall back to MCP's
  default, open-world. Clients that ask for confirmation or show a warning before
  open-world tools may now do so for these two. Every other tool keeps
  `openWorldHint: false`.
- **A broad `search` without a type filter takes about half as long.** The lookup that
  finds matches in custom models ran twice per call, once for the bridge answer and once
  for the index answer, and for a common word it is the slowest query of the call (270 to
  475 ms warm and seconds on a cold cache, against about 230 ms for the main query). When
  the index answered, the first run and its file checks were thrown away. Both lookups
  (exact name and custom models) now run once per call and feed whichever route answers.
  The file checks for the bridge answer run only when the bridge is asked. Results are
  unchanged on every route.
- **Looking up the event handlers of an object reads far fewer methods.**
  `extension_info(mode="events")`, the event handler section of
  `extension_info(mode="coc")` and the two subscriber scans in
  `extension_info(mode="points")` first selected every method in the index that has
  a `SubscribesTo` attribute (about 1,800 on a production-size index) and then read each
  one's source to look for the object name. The object name is now part of the
  full-text match, as a prefix so that longer names starting with it still match, and
  only the candidates are read. Handlers found through `classStr(…)`, `tableStr(…)` and
  `formStr(…)` are the same as before. In `mode="points"` a subscriber that has the
  object name only inside a longer identifier (`MyFooHelper` for `Foo`) is no longer
  counted, because it does not subscribe to that object. A name that starts with an
  underscore is searched the old way.
- **`validate_code(mode="references")` and the grounding gate in create and modify no
  longer stall on a label whose id or label file is not in the index.** For every
  `@File:Id` literal that did not resolve, the check asked for the full list of label
  files, which groups the whole labels table by file and model and collects the
  languages. On an index with about a million labels that took about 2 seconds per
  literal, so a class with ten such labels waited about 20 seconds. The check now asks
  only whether the file id exists: an index seek for the exact spelling, and for a
  different letter case one read of the bare id list (a few milliseconds), done at most
  once per validation. The errors and warnings reported are the same as before.
- **The symbol index is smaller and index builds write less: three indexes on `symbols`
  that no query used are gone.** Measured on a 3.3 GB index with 1.2 million symbols they
  took 284 MB, 8.6 % of the file. `idx_symbols_file_path` (223 MB) compared paths
  case-sensitively, while every lookup by path is case-insensitive and uses
  `idx_symbols_file_path_nocase`. `idx_parent_type` (49 MB) was a prefix of
  `idx_parent_type_name`. `idx_symbols_pattern_type` (12 MB) served no filter. The one
  case-sensitive path lookup, in `update_symbol_index`, is now case-insensitive like the
  rest. Nothing to do: an existing database drops the three indexes on the next start, in
  the background when it is large. The freed pages are reused by later writes, and the
  file itself only shrinks after a rebuild or a `VACUUM`.
- **`find_references` on a class is faster when it falls back to the index (no
  cross-reference database).** The fallback asks which classes implement the target with
  a `LIKE` over `implements_interfaces`, and for a target nobody implements (every
  ordinary class) that read every class row of the index: 0.6 to 0.9 s warm and several
  seconds cold on an index with 1.2 million symbols. A new partial index,
  `idx_symbols_implements`, holds only the classes that implement something, and the
  lookup now reads that instead. Results are unchanged. Nothing to do: on an existing
  database the index is built once in the background after the next start, and until it
  is there the lookup runs as before. The fallback also ran its method-body search twice
  with the same arguments and now runs it once.
- **An incremental `build_d365fo_project` build runs as a full build when a table, EDT or
  enum of the model changed since its last build.** An incremental xppc build recompiles
  only the elements whose own source changed, so after a table field moved to an EDT of
  another base type it reported 0 errors and the next full build failed in the code that
  uses the field. The build now checks the target model's tables, table extensions, EDTs,
  EDT extensions, enums and enum extensions first. A table counts as changed when its
  source is newer than its compiler-metadata copy or has none. The other types have no
  such copy and count as changed when they are newer than the newest compiler-metadata
  file of the package, which is the last time a build wrote metadata back. The result says
  `full build, switched from incremental` and why, for example "2 tables, 1 EDT changed
  since the last build: ..." with up to five names. As with the existing switch for OData
  actions, `fullBuild: false` is the same as leaving it out and does not opt out. A model
  that was never built, dependency models and builds with no such change stay as they
  were. Passing `fullBuild: true` on every build as a workaround is no longer needed.
  (#1161)
- **A new label file starts with every `LABEL_LANGUAGES` language.** A file's first
  label created all its languages, and only the supplied ones, so a first label given
  in English alone left the file English-only for good. When at least one supplied
  language is configured, a label file that has no language yet now gets every
  configured one, the untranslated ones with the English text (or the first supplied
  translation) as a placeholder, reported as a translation fallback. When none of the
  supplied languages is configured, the supplied ones are used as before.
- **A change to the custom models list applies without a server restart.** The list
  (`environment.customModels` in `d365fo-mcp.json`, or `CUSTOM_MODELS` in `.env`) was read
  once at startup, so a model added while the server ran, for example a new test model,
  stayed a Microsoft standard, read-only model until the restart. The server now re-reads
  this one setting when the file it came from has a newer modification time, checked at
  most once a second. A model added to the list is custom on the next tool call, and a
  model removed from it stops being custom, unless the server also detected it on its own
  (the workspace, the active project, a model it wrote into). A value set in the real
  environment (the shell, the `env` block of `.mcp.json`, App Settings) still wins and is
  never replaced from a file. Nothing is indexed by this: a newly listed model that is not
  in the index yet still needs `update_symbol_index(model=…)`. (#1161)

### Fixed
- **A generated Workspace form, and a DetailsTransaction form generated before its table has
  fields, now build.** Since this release a build fails on a form that breaks its pattern
  (the `build_d365fo_project` entry below), and the scaffold wrote two forms the
  platform's own PatternAnalyzer rejects. The Workspace scaffold had no list
  section unless `sections` was passed, and WorkspaceOperational 1.1 requires one, so every
  `generate_object` Workspace form came back "❌ Compiled; form pattern errors" with
  "SectionRelatedLinks is missing". It now gets one list section, `ListSection` with a grid
  over the primary data source captioned `@SYS6188` ("List"), when no `sections` are
  named. DetailsTransaction left out its required `HeaderTitle` when no field of the table
  was known. It now writes it unbound, as DetailsMaster already did. All nine scaffold
  patterns, with and without fields, now pass both the validator and PatternAnalyzer.
  A section named in `sections` also lost its caption, because `<Caption>` was written
  after `<FastTabExpanded>` and the metadata deserializer drops an element out of order;
  it now comes first, and the `<FrameType>` no tab page has is gone. Forms generated
  before the fix need the section, the HeaderTitle control or the caption added.
- **`d365fo_file(action="generate")` previews the object `create` would write, under its
  name and at its path.** Generate used `objectName` as passed and built the path as
  `<packagePath>\<model>\<model>\…`. Under a configured prefix the preview said
  `<Name>RentEquipmentJob</Name>` (and renamed the caller's `class ContosoRentEquipmentJob` back to
  match) where `prepare` and `create` named the object ContosoRentEquipmentJob, and it
  recommended the Microsoft PackagesLocalDirectory where `create` writes into the custom
  write root (`customPackagesPath`), in the package the model's descriptor names. Generate
  now names the object and resolves its file with the same code as `create`, says so when
  the name differs from the one passed, refuses a name `create` would refuse, and takes
  `packageName` / `packagePath` as `create` does.
- **`create` and `generate` find the model when `modelName` is its package's name, and warn
  before they make a new model folder.** Descriptors are matched by the model's `<Name>`, so
  `modelName: "ContosoCore"` for package ContosoCore holding model "Contoso Core" matched
  nothing and the write fell back to `<root>\ContosoCore\ContosoCore`, a new folder beside
  the model's own, without a word. A name that is the `<ModelModule>` of exactly one model
  now resolves to that model (`…\ContosoCore\Contoso Core\…`) and the reply says so and
  names the model to pass next time. It is resolved before `create` checks the model, so
  the cross-model guard, the Microsoft-model check and the naming all see "Contoso Core",
  and a workspace that targets "Contoso Core" no longer refuses the write as one into
  another model. A package with several models, or a name no
  descriptor knows, keeps the old fallback folder, and the reply now warns that it is a new
  model folder.
- **First-start indexing waits for its worker to finish closing the index.** The server
  terminated the indexing worker the moment it reported its result. The worker closes its
  database after it reports (the step that folds the write-ahead log into the index file
  the server then opens), so that close and the worker's last console lines could be cut
  off. The worker is now left to exit on its own and the result is handed over when it
  has. A worker that does not exit within a minute is terminated as before.
- **New tables and menu items get the OperationalDomain and SubscriberAccessLevel xppbp
  expects.** Neither writer set OperationalDomain, the bridge's property setters know
  neither property on a menu item, and a Staging or TempDB table kept Visual Studio's
  Read=Allow. Every create therefore drew BPCheckTableOperationalDomain… /
  BPCheckTableSubscriberAccessLevel… / BPCheckMenuItemOperationalDomain… /
  BPCheckMenuItemSubscriberAccessLevel… warnings. `d365fo_file(action="create")`,
  `generate_object(mode="scaffold")` for tables and the report scaffold now write the
  values the checker names in its messages: on a table Local and No Access for TempDB,
  InMemory and Staging, otherwise Company (or Shared with SaveDataPerCompany=No) and
  Read. On a menu item Local and No Access for an Action item, Shared and Read for
  Display on a form and for Output, Shared and every permission for Display on a class.
  A Display item on a form whose data sources are all Local (TempDB) tables gets Local and
  No Access, read from the form and its tables in the index.
  `properties.operationalDomain` and `properties.subscriberAccessLevel` (now also
  `"No Access"`) override them. The reply lists what was written and why.
- **A new table no longer fails the field-level best-practice rules.** After every table
  create the server now makes PrimaryIndex and alternate-key fields AllowEdit=No and
  Mandatory=Yes (BPErrorTablePrimaryKeyEditable / …NotMandatory, staging tables
  included), puts a field that is in no field group into AutoReport and fills an empty
  AutoReport (BPErrorTableFieldNotInFieldGroup, BPErrorTableMissingGroupAutoReport),
  adds the table relation a field's EDT describes, TempDB tables included, except on the
  key field the EDT itself points at (BPErrorEDTNotMigrated,
  BPUpgradeMetadataEDTRelation), and gives every relation
  OnDelete (default Restricted, or `relations[].onDelete`) plus Cardinality,
  RelatedTableCardinality and RelationshipType when missing (BPCheckMissingDeleteActions,
  BPErrorTableRelationshipPropertiesCompleteness). An explicit AllowEdit=Yes or
  Mandatory=No and fields with `ignoreEdtRelation` are left alone.
- **EDT relations point at the right field.** The scaffold took the related field from
  the EDT name and the table from `edt_metadata.reference_table`, which holds only the
  legacy ReferenceTable property. A CustAccount field got no relation at all, and an EDT
  whose key field is named differently got a wrong one. The EDT's own `<Relations>` (or
  `<TableReferences>`) is now read, so CustAccount relates to CustTable.AccountNum.
- **The smart table writers no longer add a delete action that blocks deleting the new
  table's own rows.** Both the bridge's CreateSmartTable and the XML builder wrote a
  Restricted delete action on the new table for every relation target, pointing at the
  parent table. That stopped a row from being deleted while its parent existed and drew
  "DeleteAction X has no explicit relation set" (BPUpgradeMetadataDeleteAction). The
  builder no longer writes it, the create removes the bridge's, and the relation's
  OnDelete=Restricted protects the parent instead. A delete action that names its
  relation, or comes from your own `xmlContent`, is kept.
- **On UDE, a tool call made right after the server starts no longer misses the custom
  metadata folder.** The server marked the XPP config as loaded before reading it had
  finished, so a call arriving during that read (in practice the first few seconds after
  `initialize`, while the bridge was being set up) saw no config: the custom packages path
  was empty, so e.g. `run_systest_class` reported "class not found" for a class in the
  custom model, and the environment counted as traditional instead of UDE. If the tool call
  won the race, the bridge itself was set up without the custom metadata folder for the
  whole session. Every caller now waits for the same read; an XPP config that cannot be
  read is logged and treated as missing.
- **A build, DB sync, BP check or test run no longer waits 15 minutes and fails on a lock
  whose owner died, when Windows has given that owner's process id to another process.**
  An operation lock records its owner's process id, and a lock whose owner is running is
  never taken over. When the owner died without releasing the lock (a crash, a killed
  server) and the id went to a new process, the lock looked held, and every caller waited
  the full `OPERATION_LOCK_TIMEOUT_MS` and failed with "Timeout waiting for filesystem
  lock". A lock whose owner has not refreshed it for three heartbeats (3 minutes by
  default) is now checked: if the process with that id started after the lock was taken,
  it cannot be the owner, and the lock is taken over. A restarted server that got the
  crashed one's id no longer waits on itself either. While the start time cannot be read,
  the lock is kept as before.
- **`run_systest_class` on UDE said it could not find SysTestConsole, as if a path were
  wrong.** No path can make it work: SysTestConsole only runs tests against a local AOS,
  and on UDE the AOS is hosted in the cloud, so even where it is found it stops with
  "Failed to obtain app setting ... Common.HostingEnvironment" before any test runs. On
  UDE the tool no longer looks for it and runs the tests in the cloud runtime instead
  (see *Added*). A classic VM detected as UDE can set `environment.type` to
  `traditional`; the UDE setup replies say so.
- **`build_d365fo_project` could report a build that started before your latest edits as
  this call's result.** A call that found a build of the same model running attached to
  it, without checking whether sources had changed since it started, and returned its
  "✅ Build succeeded" for code it may never have compiled. A finished build was already
  checked this way. Now such a call waits for the running build and the post-build steps
  run for it in this server process, lets the calls waiting on it collect it, and then
  builds the current sources, saying so in the result. When the check cannot finish in
  time (a large model while the compiler is reading it), the call attaches as before and
  says the result may not cover edits made after that build started.
- **A call that attached to a running build lost the post-build steps it asked for.**
  Only the call that collects the result runs `bpCheck` and `dbSync`, with its own
  options, so `dbSync: true` from a second call that attached to someone's plain build
  synced nothing; its result only noted that post-build steps ran once, for the other
  call. That call now runs the steps it asked for that the collecting call did not
  (`deploy` included). It never repeats one that already ran, and when several waiting
  calls need the same step, it runs once and they share its result. When the build was
  collected in another server process, the steps that cannot be confirmed are named, and
  a missing `dbSync` or `deploy` makes the result an error.
- **`build_d365fo_project` went silent while it ran `bpCheck` or `dbSync`.** After the
  compile the tool sent no progress notifications, so a long best-practice check or sync
  could outlast a client's request timeout (about a minute in VS Code), and the client gave
  up on a call that was still working. Now a heartbeat runs during those steps, and the
  progress value keeps increasing across all phases of the call, as MCP requires.
- **`search(scope="extensions")` returns every custom object, and `prefix` is the object
  prefix (#1212).** The scope is described as "custom/ISV models only", but it returned only
  extension-shaped rows (`*_Extension`, `Base.SuffixExtension` and their members). New custom
  classes, tables and helpers never appeared, and `type:"class"` could not bring them back.
  `prefix`, described as an object prefix (`ISV_`), was matched against the model name, so a
  model whose name does not start with its object prefix returned nothing at all. Now the
  scope returns every symbol in a custom model, and `type:"class-extension"` (or another
  `*-extension` type) narrows it to extensions. `prefix` matches the object name or, for a
  member, the object it belongs to, and anywhere in an extension-shaped name. A model name
  that starts with `prefix` still matches, so existing calls keep working. Results put an
  exact name first, then extension-shaped rows (the old result set), then names that start
  with the query. `model IN (custom models)` stays the leading predicate, so the
  `idx_symbols_model` seek is unchanged. Result captions say "custom models" instead of
  "custom extensions".
- **Menu checks on a write-only companion: the other extensions of the base menu.** The
  parent check of `add-menu-item-to-menu` and `add-submenu` on a `menu-extension`, and the
  element-name checks of both (a submenu name already in use is refused, a repeated item
  is named `<item>N`), read the other extensions of the base menu from the index only. A
  write-only companion has no index, so a parent another extension adds was refused
  there, and a name one of them uses was written and failed the next build ("The name '…'
  is not unique"). Without index rows they are now read from the package folders
  (`<root>/<Package>/<Model>/AxMenuExtension/<BaseMenu>.*.xml`); backup copies a modify
  leaves next to a file (`….xml.backup-…`) are not read. The scan is the one that finds a
  standard base menu (`findAotFilesInAllPackages`), now shared and taking the
  package/model folder list once per process, and matching file names in any casing.
- **`get_object_info` for a form no longer prints an empty code block per method** when the
  index holds method names but no source (a compiled form).
- **The cross-model guard no longer advises an extension that cannot compile.** A write
  into the workspace's test model (or any model built on the workspace model) was refused
  with "Extend it from <workspace model> instead: create class-extension …". The test
  model references the workspace model, never the reverse, so the workspace model cannot
  see the class, and that extension would not compile. Agents followed the advice, failed,
  and fell back to creating tests in the main model and moving them by hand. The guard now
  reads both descriptors when it refuses: for a model whose `<ModuleReferences>` lists the
  workspace model, it says an extension is impossible and why, names the model as the
  workspace's test model when the workspace model lists it in `<InternalsVisibleTo>`, and
  drops the "half-finished pieces are evidence of a mistake" line, which does not hold
  there. It still refuses: the only route remains the user's
  `D365FO_CROSS_MODEL_WRITE_MODELS`. For a shared model the workspace builds on, the
  original case, nothing changes, and with no descriptor found the wording is as before.
- **`labels(action="create")` writes only the languages the label file has.** Every
  folder under the model's shared `LabelResources` was treated as a language of the
  target file, so a sibling label file's `ja` added a `.ja.label.txt` and a
  descriptor to a file that never had Japanese. Supplied translations and an explicit
  `languages` scope still add a language.
- **X++ source round-trips exactly through `add-method`, `replace-code` and `create`.**
  Every XML entity in the source was decoded, so a doc comment's `P&amp;L` became a
  bare `&` (malformed XML documentation, BPXmlDocMalformed) and markup in string
  literals changed. The decode now runs only on a payload that arrived
  entity-encoded as a whole (no literal angle bracket, and an entity outside any
  string literal).
- **`modify-property` on a form's Design replaces the property in a CRLF file.** The
  "already there" match expected `\n`, so on a saved (CRLF) form a second `<Pattern>`,
  `<PatternVersion>` or `<Style>` was added beside the old one, and the deserializer kept
  the old one. An empty value now removes a Design property instead of writing an empty
  element, and the post-write check finds a value whose element carries `xmlns=""` and
  makes no value check for a removal (both were reported as "NOT in the file").
- **Form pattern validation now follows the platform's own pattern definitions.**
  `object_patterns(domain="form", action="validate")` and the `FORM_PATTERN_ENFORCE`
  gate on `d365fo_file` create checked forms against a catalog curated from the
  Microsoft Learn pages, and where it disagreed with the compiler it blocked forms
  that compile and passed forms that do not: it knew `TaskSingle` (the platform
  pattern is `Task`), wanted `FillText` 1.0 with a String (the platform has only
  "UX7 1.0", which takes a StaticText or a String), thought `ToolbarList` 1.1 was
  newest (1.2 is), took a Group for the TaskParentChild child part (it is a Tab
  after a splitter group) and never checked the property values the compiler
  requires (a CustomFilters group needs ViewEditMode Edit, a FillText child
  HeightMode SizeToAvailable). The validator now reads every FormPatterns and
  SubPatterns definition embedded in `Microsoft.Dynamics.AX.Metadata.Patterns.dll`,
  generated into `src/knowledge/formPatterns/platform.generated.ts` together with
  the metamodel default of every property they name, and interprets them the way
  the platform's `PatternAnalyzer` does: exact name and version, parts with their
  counts and order, OneOf alternatives, allowed sub-patterns per part, extension
  controls identified by their extension name, and property values checked at
  their default when the XML omits them. New rule **FP011** (error) reports a
  required property value that is not met. FP009 (curated property hints) is
  retired. Measured on the shipped forms: the platform's `PatternAnalyzer` accepts
  all 26,810 patterned nodes of the 9,502 shipped forms, and the validator raises
  zero errors on them.
- **Generators no longer emit pattern names and versions the compiler rejects.**
  The curated catalog now uses the platform names (`Task`, `LookupGridOnly` for the
  basic lookup, `SectionTiles`, `SectionRelatedLinks` and the other workspace
  sections it had as `Workspace_Tiles` and similar) and the platform's version
  lists, and drops `SidePanel` and `Workspace_SummaryNumbers_UnboundFields`, which
  are not patterns. The Dialog template sets ColumnsMode Fill on its
  FieldsFieldGroups pages and writes their Caption where the deserializer reads it,
  the Workspace template adds the required related-links section, the DetailsMaster
  template always emits the required header title control, and the pattern
  expander writes control elements in canonical order and the Design Style the
  platform requires.
- **The pattern expander builds from the platform definition, so every long-tail
  pattern gets a deterministic scaffold.** `generate_smart_form` expands patterns
  without a hand-written template through `expandPatternToXml`, which walked the
  curated catalog structure and built forms the platform rejects for 22 patterns
  (the Dialog, DropDialog, Lookup, FormPart, SimpleDetails and workspace variants,
  `Wizard`, `AdvancedSelection`), so those fell back to a template or clone. It now
  reads the platform definition of the declared pattern version: one control per
  required part in definition order (a OneOf only when none of its alternatives is
  optional), every Equals property rule the metamodel default does not already
  meet, a caption for a Caption or Text that must not be empty, a grid's
  DefaultAction pointed at the sibling default-action button, and for a
  sub-pattern part the first named sub-pattern (FieldsFieldGroups when listed),
  declared and expanded in turn. A `$Button` part whose rule sets Command becomes a
  CommandButton, a QuickFilter targets the emitted grid. All catalog patterns the
  platform defines now expand validator-clean, and the expander test's gap list is
  empty. The datasource, grid-field and caption behaviour is unchanged.
  `npm run oracle:form-expansions` (Windows) runs every expansion through the
  platform's own PatternAnalyzer, with a negative control that must fail: all 27
  are accepted. It found what the validator cannot see, now fixed: a plain
  extension control's WidthMode written after its FormControlExtension (the
  deserializer drops it), duplicate column names when a pattern has two grids, a
  QuickFilter aimed at the first grid of the form instead of its own, and an empty
  `<Controls />` on buttons and fields, which shipped forms never write.
- **Large bridge replies are read in linear time and keep their non-ASCII characters.**
  The client appended every stdout chunk to one string and searched it for the newline
  from the start, so the work grew with the square of the reply size (measured on the
  same loop: 208 ms for a 5 MB single-line reply and 2.7 s for 20 MB, against 22 and
  122 ms when only the new chunk is searched). It also decoded each chunk on its own, so
  a multi-byte character that fell on a chunk boundary became U+FFFD, which corrupted
  labels, comments and source text with non-ASCII characters in large replies. Stdout is
  now decoded as one stream and only the newly arrived text is searched. Nothing to
  change on your side.
- **Scanning the workspace no longer blocks the server for a second or more on a large
  repo.** For every `.xml` file the scan resolved the real path of the file and of the
  workspace root again, synchronously, and then read the file times one file at a time.
  On a workspace of about 2,400 files that was over a second with the server unable to
  answer anything else, and it repeated often because the scan result is kept for 15
  seconds and every write drops it. `get_workspace_info`, the context snapshot and every
  read that includes the workspace paid it. The root is now resolved once per scan, file
  times are read 16 at a time, and a real path is resolved only for an entry that is a
  link or sits below a linked directory. The same change makes the link check effective:
  a file link inside the workspace whose target is outside the workspace root was meant
  to be skipped but was listed, because the check also accepted the path as written. It
  is now skipped with a warning. Links that stay inside the root, and a workspace root
  that is itself a link or junction, work as before. Nothing to configure.
- **`analyze_code(mode="completeness")` no longer suggests methods from unrelated classes,
  and no longer scans every method in the index, for a class with no known pattern.**
  When a class had no pattern type in the index and its name did not end in Helper,
  Service or Controller, the pattern stayed `Unknown` and the tool looked for classes
  whose name ends in "Unknown". That read about a million method rows on a
  production-size index, and what it found were classes that only happen to be named
  that way, so their methods were offered as "missing". Such a class now gets no
  suggestions and no query runs. The report says that the class has no known pattern
  and nothing was compared, where it used to say the class "appears complete". Classes
  with a known pattern get the same suggestions as before.
- **Generated ListPage and Workspace forms write AllowCreate, AllowDelete, AllowEdit on
  their data source in the platform's element order.** The templates wrote AllowCreate,
  AllowEdit, AllowDelete. The order inside a form data source, measured on Microsoft
  standard forms (13,234 data sources, no pair of elements in both orders), is
  AllowCreate, AllowDelete, AllowEdit, and the platform drops an element it reads out of
  order, so the read-only data source of a generated form could lose AllowDelete=No. The
  same order is fixed in the smart XML builder. Forms generated earlier keep the old
  order: swap the two lines in the form XML, or recreate the form.
- **`d365fo-mcp index` no longer replaces a working index with an empty one when the pinned
  XPP config file is gone.** Visual Studio keeps the old XPP config after a UDE update, but a
  cleanup that deletes it, or a removed environment, leaves `environment.xppConfigName`
  naming a file that no longer exists. `start` and `doctor` warned about that pin, but `index`
  (and `rebuild-instance.ps1`, which runs it) did not check it. The extraction then found no
  UDE config and read the packages folder found by scanning the drives, which on many UDE
  machines is an empty leftover `C:\AosService\PackagesLocalDirectory`. It extracted no
  models, exited 0, and the full rebuild cleared the database. Now `index` refuses such a
  target before extracting, keeps the existing index, and names the fix
  (`d365fo-mcp instance upgrade <name>`). `extract-metadata` itself also stops with an error
  when the pinned name matches none of the XPP configs on the machine, instead of falling back
  to the drive scan. This covers direct `npm run extract-metadata` runs and a pin that differs
  from the file name only in case. A machine with no XPP configs falls back as before.
- **`build_d365fo_project` syncs a table a later call names when the build was started with
  `dbSync: true`.** `dbSync: true` syncs the project's tables (a full sync only without a
  project), but it was taken to cover any table list: a call that collected or waited on
  that build with `dbSync: ["SomeTable"]`, for a table outside the project, got the result
  with its sync section and the table was never synced. The table is now synced by that
  call, and its result shows the sync. A full sync still covers every list, and a repeat of
  `dbSync: true` still collects without syncing again. The sync tool now reports what it
  synced to the build tool.
- **A bulk label update now says "updated", and the schema names update for `labels[]`.**
  `labels(action="update", labels=[…])` already worked, because update runs the create code
  with overwrite on. The reply header was hard-coded, so a bulk update answered
  `labels(action="create", labels=[…]): N created`, and the schema tagged `labels[]` as
  `[create]` only, so an agent had no reason to try it and fixed labels one call at a time.
  The header now names the action that ran and counts what each entry reports:
  `N updated, N failed (of N)` for update, `N created, N failed (of N)` for create. An entry
  that was left alone is counted apart as `unchanged` (update with no translation that
  applies, or create of a label that already exists) or `reused` (create with
  createIfMissing). Before, each of these was counted as created. Those two counts appear
  only when they are not zero. An update that has to create a missing label still counts as
  updated. The `labels[]` schema tag is now `[create|update]`, and the labels op-spec says
  the same. Nothing to do. (#1161)
- **`build_d365fo_project` fails a build whose forms break their pattern, as a pipeline build
  does.** A pipeline build (MSBuild and Microsoft's BuildTask) compiles the whole package and
  rejected a form whose `FieldsFieldGroups` header had no `ColumnsMode` `Fill`, while an
  incremental build here had passed it with 0 errors: xppc does not report pattern errors for
  forms it does not recompile. After a successful xppc build the tool now validates every form
  of the package against the platform's pattern definitions (the rules of
  `object_patterns(domain="form", action="validate")`). Errors give
  `❌ Compiled; form pattern errors a pipeline build rejects` and list each form, control and
  property. `FORM_PATTERN_ENFORCE=false` keeps them as a warning.
- **`labels(action="create")` adds a language to a label file only when `LABEL_LANGUAGES`
  lists it.** Any supplied translation still added its language, so a caller that
  translated into every language it had seen in the model (another label file's `lt`,
  `nb-NO`) gave the target file new `.label.txt` files and descriptors anyway. Without
  `languages`, a translation for a language the file lacks is now written only when
  `LABEL_LANGUAGES` lists it, and otherwise skipped with a `Not written:` warning. The
  match is exact apart from case: `fi` and `fi-FI` are different languages, so use the
  codes of your locale folders. Languages the file already has are always written, an
  explicit `languages=[…]` still adds any language, and with `LABEL_LANGUAGES` unset or
  `all` nothing changes. The warning is also given when every other language already
  had the label. The tool description, the op-spec and the `index.labelLanguages`
  description in `docs/CONFIGURATION.md` now say so. The indexer and create
  read the setting through one parser, so the indexer also accepts `en_US` for `en-US`,
  and a value with no usable code (`" , "`) indexes no language instead of every one.
- **`labels(action="create")` no longer replaces a label file it cannot read.** A
  `.label.txt` that existed but could not be read (locked, no permission) was treated as
  empty and rewritten with only the new label, losing every other label in that
  language. The call now fails with the read error and writes nothing to that file.
- **`labels(action="create", createLabelFileIfMissing=false)` refuses a new label file
  even when the model has other label files.** The guard only fired for a model with
  no label folder at all, so a mistyped `labelFileId` in a model with other label files
  quietly became a new label file.
- **`d365fo_file(action="undo")` can remove label files that `labels(action="create")`
  created, with their project entries.** The labels tool never recorded the descriptors
  and `.label.txt` files it wrote, so undo refused to delete them ("this session did not
  create it"). They are now recorded, and undo also removes the `.rnrproj` entry of the
  file it deletes when the create added that entry, retrying while Visual Studio holds
  the project. Once a later call adds a label to such a file, undo refuses it, because
  deleting the file would also delete the labels added since.
- **`labels(action="info", labelFileId=…)` no longer lists a language whose label file is
  gone, and drops its stale index rows.** The index keeps a deleted language's rows
  until the next build, and info reported it as a language of the file, which invited a
  create that recreated it. Such languages now show as `Stale index`, each missing path
  as `(missing on disk)`, and their rows are removed from the label index, so search
  stops returning them too. Rows are removed only while another file of the same label
  file is on disk: when none is (an index built on another machine, a drive that is not
  mounted), info says so and changes nothing. Without `model`, each model's file is
  judged by its own paths.
- **`d365fo_file(action="modify", operation="remove-field")` no longer leaves the table's
  field groups naming the removed field.** The bridge removes the field from `<Fields>`
  and nothing else, so every `<AxTableFieldGroupField>` that listed it stayed in the file
  and the next build failed on a field group that references an unknown field. After a
  successful removal the server now takes the field out of the field groups of the same
  file: the `<FieldGroups>` of a table, and on a table extension both its own
  `<FieldGroups>` and its `<FieldGroupExtensions>`. Names match in any letter case and
  the reply lists the groups. Indexes, full-text indexes, relations, mappings,
  `TitleField1` / `TitleField2` and field properties that still name the field are not
  changed, because removing them changes what the table does. The reply lists each one
  in a warning with the operation that fixes it (for an index it also says when it is the
  table's `PrimaryIndex`, `ClusteredIndex` or `ReplacementKey`). Nothing to do for
  callers. A field that was in no group gets the same reply as before.
- **`d365fo_file(action="modify", operation="modify-property")` with `ReferenceField` gives
  an existing EDT its table reference.** The property was listed for EDTs but refused with
  "Unknown AxEdt property 'ReferenceField'", because the related field is not a scalar
  property. It is a child of `<TableReferences>`, which no property setter writes. So an
  EDT could not be pointed at a table and field without hand-written XML. The value is now
  written on the XML as the EDT's single `<AxEdtTableReference>` (`<RelatedField>` and
  `<Table>`). Pass `propertyValue="AccountNum"` when the EDT already has a ReferenceTable,
  or `propertyValue="CustTable.AccountNum"` to set `<ReferenceTable>` and the reference in
  one call. An existing reference is updated in place. When the EDT also carries one
  legacy `<Relations>` entry (`AxEdtRelation`), as many shipped EDTs do, that entry gets
  the same table and field and the reply says so. A bare field on an EDT with no
  reference table is refused with a message that asks for the table. An EDT with more
  than one legacy relation or more than one table reference is refused too. EDT
  extensions are not covered (#1161).
- **`modify-property` sets a menu item or menu property the file does not have yet.** The
  bridge has a case for only a few menu item properties and none for a menu, and the XML
  fallback could only replace an element that was already in the file. So
  `d365fo_file(action="modify", operation="modify-property")` with `Parameters`,
  `EnumParameter`, `EnumTypeParameter`, `ImageLocation`, `NeedsRecord` and others failed
  with "Unknown AxMenuItem property" on every `menu-item-display`, `menu-item-action` and
  `menu-item-output` that did not carry the element, and `SetCompany`, `FeatureClass` or
  `ConfigurationKey` failed the same way on a `menu`. After the bridge declines, the
  property is now written on the XML: an existing top-level element is replaced, a
  missing one is inserted where the serialiser puts it (alphabetically after `Name`, and
  ahead of `Elements` on a menu). The name is matched in any case and written in its
  real casing. An empty value removes the element, because the default is expressed by
  absence. A name that is not a property of the object is refused with the list of known
  ones, and nothing is written. The known names are the metamodel's writable scalar
  properties of `AxMenuItem` and `AxMenu` (so `ExtendedDataSecurity` on a menu item and
  `NormalImage`, `IsObsolete` or `MenuItemName` on a menu, which standard objects carry,
  are accepted), and the order was checked against the Microsoft standard menu items and
  menus. `MenuItemName` on a menu sets the menu's own element, never the one of a menu
  item below it. `ObjectType` and `OpenMode` stay with the bridge, which checks their
  values. Menu item and menu extensions are not covered (#1161).
- **`add-control` on a form extension no longer writes a String control for a type it
  does not know.** An unknown `controlType` fell back to `AxFormStringControl` and reported
  success, so a requested reference group became a text box bound to nothing. A type the
  caller names that the writer cannot produce is now refused, with the supported list, and
  nothing is written. A type picked from the field's EDT still falls back to String.
- **Writes and lookups for a model whose package has another name no longer take half a
  minute each.** When the package folder is not named after the model (a package holding
  several models, a model in a package of another name, or a mistyped model name), the
  server reads every package to build a model-to-package map. That map was thrown away
  after each use, so every create, modify, label write and project check built it again.
  The build also opened every subfolder of every package, although the comment called
  that the fallback for a package without descriptors. On a machine with 178 packages
  one build took over 30 seconds, under 2 of them for reading the descriptors. The map
  is now built once per set of package roots and shared, and subfolders are opened only
  in a package whose descriptors name no model. A model the map does not know triggers
  one rebuild when the map is older than 5 seconds, so a model created in Visual Studio
  is found without a restart and a mistyped name cannot cause a rebuild on every call.
  Changing a model descriptor through the server drops the map. One behaviour change: a
  folder with AOT content that no descriptor of its package declares is no longer
  treated as a model when that package has descriptors. Nothing to configure.

### Security
- **A menu item or menu file that starts with a long run of XML comments can no longer
  hang `modify-property`.** The pattern that skips leading comments to find the root
  element matched a comment body lazily inside a repeated group, so input such as
  `<!--` followed by many `--><!--` backtracked exponentially: 28 repetitions took about
  48 seconds and blocked the server. The comment body is now matched with no ambiguity
  and the same input returns at once. Real menu files are unaffected (CodeQL js/redos).

### Dependencies
- **New:** `@azure/msal-node` 7.1.1, for the Dataverse sign-in above. Pure JavaScript, no
  native add-ons; with `@azure/msal-common` and `jsonwebtoken` (and their `jws`, `semver`
  and `lodash.*` helpers) it adds 16 packages to the lockfile and changes none.
- **Lockfile refreshed with `npm update`.** Runtime: `@azure/msal-node` 7.2.1,
  `@clack/prompts` 1.9.0, `@modelcontextprotocol/sdk` 1.32.2, `commander` 15.1.0, `dotenv`
  18.0.10, `express` 5.3.0, `express-rate-limit` 8.7.4, `zod` 4.6.7. Dev: `@biomejs/biome`
  2.6.6, `@types/node` 26.6.6, `vitest` and `@vitest/coverage-v8` 5.1.0. The ranges in
  `package.json` are unchanged.

## [1.23.0] — 2026-11-05

### Added
- **`reserved-words` knowledge topic.** `get_knowledge(topic="reserved keywords")`
  answered with the `switch` topic. The new topic lists the compiler's own keyword
  set (`XPP_KEYWORDS`, read when the module loads, so a recapture updates it),
  grouped by kind, with the `in` exemption, the `@` escape, the positions the
  compiler rejects and where the language reference differs from the compiler.
- **Exact label lookup: `labels(action="search", exact=true)`.** The search matches
  words in the label id, text and comment, ranked by relevance, so "the label whose text
  is exactly X" came back as dozens of candidates to compare by hand; and from the third
  search call every answer opened with a STOP notice, which ended a legitimate workflow
  that checks one text per label and language before creating it. With `exact=true` the
  answer is the labels whose text equals the given text after normalising both sides
  (Unicode NFC, trimmed, inner whitespace collapsed, case-insensitive including non-ASCII
  such as umlauts), across every label file and model of that language (`model` /
  `labelFileId` narrow it). Text from `query` (string or array, in `language`) and/or
  `texts=[{language, text}, …]` (max 12). Each match is listed as
  `@File:Id  [model]  <language>: "<text>"` with the label's other indexed translations,
  in a fixed order: custom models first (`CUSTOM_MODELS`, `EXTENSION_PREFIX`,
  `D365FO_MODEL_NAME`), then label file id, then label id. `maxMatches` (1..50, default
  20) sets how many are listed; the cut comes after sorting, so a custom copy is never the
  one left out ("Buchungen" alone is 45 standard labels). With more than one match, a
  distribution line says where all of them are
  (`46 exact matches: ApplicationPlatform: SYS 27, RET 17, GLS 1`). A miss is `no exact match for "<text>" (<language>)`, with "language X is not indexed"
  when it has no rows. The lookup is deterministic, so it is not counted toward the
  search-call budget, records no search history and never carries the STOP notice or the
  "create your own label" advice. `exact`, `texts` and `maxMatches` are accepted flat or in `params` and
  documented in the op-spec (`get_knowledge(kind="op-spec", topic="labels")`); the
  published schema is unchanged. Normal searches are byte-for-byte unchanged.
- **`update_symbol_index(model="X")` re-indexes what changed in one custom model,
  without naming the files.** After a git pull, a branch switch or a Visual Studio
  session the agent does not know which files moved, so it listed them one by one or
  worked on a stale index until the next full build. The model form walks the model's
  folder and re-indexes every file whose mtime differs from the one recorded when it was
  last indexed, adds new files, and removes the rows of files deleted from disk, with
  one bridge refresh for the lot. Changes are judged per file (new table
  `indexed_files`, filled by every incremental index of a file), not against
  `last_indexed_at`, which every write bumps and which therefore hides a file changed
  before an unrelated write. A model's first pass reads all its files once (1,474 files
  in about 16 s on a real ISV model), later passes about 1.5 s when nothing changed.
  Standard models are refused (build-database owns them), and so is `filePath` together
  with `model`. The stale-index warning in `get_workspace_info` now suggests this call
  instead of the single newest file. The tool's description was tightened so the schema
  stays inside its budget.
- **Every object type can be read from the database alone, and data entities show their
  entity properties.** Builds on the stored form XML from 1.22.0 (#1178): the index now
  stores every object's original XML (gzipped, table `object_source`, keyed by object type,
  name and model), so on a host with no AOT files and no bridge, such as the Azure
  read-only instance, `options={include:"xml"}` returns the XML of any stored object
  (including `data-entity`, and `class-extension` through its AxClass), and views, data
  entities, maps, queries and reports render from the stored copy, labelled as such.
  `findBaseObjectXml` (clone and extension scaffolding) reads it too. A file on the host
  always wins over the stored copy. When the XML is read (no bridge, no older extracted
  JSON), the data-entity reader now shows public entity and collection name, OData
  (`IsPublic`), DMF, category, the data source tree, each field's data source and label
  text. Single-file `update_symbol_index` keeps the copy in step. Extensions are not
  stored. Extracted JSON for every non-extension type now carries `raw` and grows
  accordingly (sizes in SETUP_AZURE.md); stored copies appear after a re-extract and
  re-index.
- **Extension name formats.** The naming styles place one token at a fixed spot, so a
  convention that fixes the whole name could not be expressed: `{0}.CTSO` for every
  element extension, and a CoC-class token chosen by the type of the object extended
  (`CTSO_{0}Cls_Extension`, `CTSO_{0}Dbt_Extension` for tables, `CTSO_{0}Frm_Extension`
  for forms). New settings `EXTENSION_ELEMENT_NAME_FORMAT`, `EXTENSION_CLASS_NAME_FORMAT`,
  `EXTENSION_CLASS_NAME_FORMAT_TABLE`, `EXTENSION_CLASS_NAME_FORMAT_FORM` (`{0}` = the
  extended object, `_Extension` always appended to class formats) and
  `EXTENSION_NAME_FORMAT_UNDEFINED` (`ask` | `class-format`). Create, the modify lookup,
  `prepare`, `generate_object`, the cross-model suggestion and `validate_object_naming`
  apply them. The extended object's type comes from the call (`[ExtensionOf(<kind>Str(…))]`,
  `properties.baseObjectType`, `validate_object_naming(baseObjectType)`), never from
  its name or the index, so the write-only companion and the shared server produce the
  same name. Cases no format defines (form data sources/controls, views, entities, maps …,
  or no type given) are answered with "ask the user for the name and call again with an
  explicit name" by default. Empty (the default) = names exactly as before.
- **Cross-references from a SQLite export of DYNAMICSXREFDB (`D365FO_XREF_SQLITE_PATH`).**
  A server without the C# bridge (a shared read-only server on Linux) answered
  `find_references` with a name-based scan of X++ method bodies: no metadata references
  (table fields using an EDT, form data sources, relations), no type scoping, and "inconclusive"
  for EDTs, forms, queries, views and reports. With `D365FO_XREF_SQLITE_PATH` naming a SQLite
  copy of the cross-reference database (tables `Modules`, `Names`, `References` with the
  source ids, a `NOCASE` index on `Names.Path`, indexes on `References.TargetId`/`SourceId`,
  and `meta.schema = '1'`), `find_references` and the CoC-extension, event-handler and
  API-usage lookups answer from that file with the bridge's queries and result shapes. The
  bridge still comes first when it has the database. Every query is bounded: 500 rows per
  target shape as the bridge, totals counted up to 20,000 (shown as `20000+`), event and
  caller scans up to 20,000 references, with "more available" in the answer. A file whose
  export left out the references without a source name (about a third of a full xref, from
  test code; no tool can show them) and says so in `meta.refs_without_source_removed` has its
  totals read from the `TargetId` index instead: exact up to 500,000, so for any real target,
  and without a `Names` lookup per reference. The file is
  opened read-only and immutable on first use (no lock, journal or WAL files; no extension
  loading), revalidated when it is replaced, and refused with a logged reason when it is
  missing, has no `meta` table, another schema or kind, or lacks the indexes; the server then
  falls back exactly as before, and `find_references` says why the file was refused (without
  its path, which only the log and `doctor` show) and that the server's operator can fix it. A
  query on the file that fails is reported as that, with the server log as the place to look.
  The `_Source:` line names the file and its export date; `get_workspace_info` and `doctor`
  show it too. `npm run xref:bench -- <file>` measures it.
- **`find_references` in write-only mode: the hybrid companion answers from
  `DYNAMICSXREFDB`.** In the hybrid deployment the shared read-only server has the
  symbol index but no C# bridge, so its `find_references` can only search X++ code by
  name; the local write-only companion has the bridge and the developer's
  cross-reference database, but did not publish the tool. It now does (it joins
  `ALWAYS_TOOLS`). There it answers from the bridge only: a typed name is scoped to
  its container, an untyped name or `Owner.member` goes to the bridge, which expands
  it across containers itself, and labels and AOT paths are passed as given. Where
  full mode would run the name-based scan, the companion has nothing to scan (its
  index is an empty stub), so it says so and points to the shared server's
  `find_references` instead: a bare method name without its owner, no rows for a bare
  name, no bridge, no cross-reference database, or a failed query. A zero for
  `Owner.method` is reported as "0 on the owner itself", with the headline saying that
  methods added by `[ExtensionOf]` classes were not searched (the xref DB records them
  under the extension class, and only the index knows those classes) and naming the
  explicit path. Full and read-only modes are unchanged. Clients that see both
  servers' `find_references` can hide one in their tool picker.
- **`add-menu-item-to-menu` on a `menu-extension`, with `parentMenuElement`.** The
  cross-model write guard sends an agent that wants an item in a standard menu to a
  menu extension, and create wrote one, but every modify on it was refused with
  "not supported by the bridge", so the extension could not be filled. The op now
  writes an `<AxMenuExtensionElement>` with `<Parent>` and a
  `<MenuElement i:type="AxMenuElementMenuItem">`, in the shape of the shipped
  extensions (Display without `MenuItemType`), appended to the root `<Elements>`.
  `parentMenuElement` names the submenu of the base menu, nested ones by their plain name;
  omitted, the item goes on the top level. A submenu the extension adds itself takes the
  item inside its own `<Elements>`, as shipped extensions do. A submenu that is neither in
  the base menu nor added by this or another indexed extension of it is refused with the
  list of those that are. The index holds no menus, so the base menu is read from disk,
  from whichever model of the package roots has it (`OrganizationAdministration` is in
  ApplicationSuite\Foundation); when it cannot be read, the item is written with a
  warning. The same item under the same parent again is a skip.
  XML only, no bridge change; `menu` is unchanged, except that the AxMenu fallback now
  escapes the item name.
- **`add-submenu`, and items into a submenu of your own menu.** No operation wrote a
  submenu, and the `menu-navigation` knowledge topic told agents to hand-write one with a
  `<SubMenu>` field that no shipped file has. `add-submenu` (`submenuName`,
  `submenuLabel`, `parentMenuElement`) writes an inline `AxMenuElementSubMenu` with an
  empty `<Elements />`: on a `menu-extension` as a root entry with `<Parent>`, or nested in
  a submenu the extension adds; on a `menu` (a menu of your own model) in the root or in a
  submenu of that menu. A name already used anywhere in the menu, by a submenu or by a
  menu item, is refused (element names are unique in a menu, and a duplicate fails the
  build); the same submenu under the same parent again is a skip.
  `add-menu-item-to-menu` takes `parentMenuElement` on a `menu` too, through the XML
  writer, since the C# op has no parent. That writer also no longer inserts before the
  first `</Elements>` in the file, which in a menu whose first element is a submenu put the
  item inside that submenu, and it skips an item already in the target collection. An
  item placed where another element of the menu already has its name (the same item in a
  second submenu, or an item the base menu of an extension already holds) was written
  with that name and failed the build; it is now named `<item>1`, `<item>2`, … with
  `MenuItemName` unchanged, as shipped menus do, and the reply says so. On a
  `menu-extension` this reads the base menu and its other extensions for a top-level item
  too. The knowledge topic now shows the inline shape, `AxMenuElementMenuReference` for menu
  objects, and the two operations instead of hand-written XML.

### Changed
- **`object_source` replaces `form_source`; rebuild the database after upgrading.** This
  version neither writes nor reads `form_source` (added in 1.22.0). Until a database is
  rebuilt from a fresh extract, forms on a host without AOT files have no stored copy, as
  before 1.22.0. On Azure, run the data pipelines before the App Service restarts on the
  new version (order in SETUP_AZURE.md). An old `form_source` table is left in place and
  ignored.

### Fixed
- **`search` put an extension's base object in front of its name.** The exact-match line
  prefixes the owner to tell same-named members apart, and an extension's index row
  carries its base object as owner, so a menu extension read
  `OrganizationAdministration.OrganizationAdministration.ContosoExtension` and a class
  extension `SalesTable.SalesTableContoso_Extension`, as if it were a member of
  `SalesTable`. The workspace-aware listing (`includeWorkspace` with `workspacePath`)
  had the same prefix. Extensions are now named alone, with their type, in both;
  members keep the owner.
- **KW001 missed the later names of a declaration list and sized-string
  parameters.** `int a, count;` and `void f(str 20 select)` passed, although a probe
  class showed xppc rejecting both ("'identifier' expected", "invalid name for a
  parameter"). A reserved word as a `for`, `using` or `catch` variable was already
  caught, but the fix called it a parameter; it now says loop variable / variable.
- **`extension_info(mode="coc", method=…)` counted classes that wrap nothing as wrappers.**
  "Found 12 extension class(es) wrapping "validateWrite"" listed 12 classes for `SalesTable`
  where 2 wrap it: the filter also kept every class with an empty wrap list, a leftover from
  when the list held every base method a class called. The bridge sends a list for every
  class, so empty means "wraps nothing". The count now covers only the classes whose list
  names the method (case-insensitive). The other extension classes still follow, grouped by
  extended element as before, under "Other extension classes of <object> (no wrap of "<m>"
  recorded): N". A class with no list at all (an older bridge) goes under "wraps unknown"
  and is not counted. The filesystem fallback of the index path had the same clause and
  gets the same split. Without a method filter the output is unchanged; the index path's
  database rows still include classes with an empty list, because there it can mean unknown.
- **Label file descriptors and the `.rnrproj` were written with LF line endings.** Visual
  Studio writes both with CRLF. `labels(action="create")` wrote the `AxLabelFile\<Id>_<lang>.xml`
  descriptor of a newly added language with LF (and a trailing newline VS doesn't write), so the
  first save in VS showed every line as changed. Every `.rnrproj` update (adding an object,
  removing one, adding label files) rebuilt the whole project file with LF.

## [1.22.0] — 2026-10-30

### Added
- **Forms can be read from the database alone, and `find_references` lists the forms that
  use a table.** The index stores each form's original XML (gzipped, table `form_source`,
  about +37 MB for a full standard install), so on a host with no AOT files and no bridge,
  such as the Azure read-only instance, `get_object_info` renders a form from the stored
  copy and `options={include:"xml"}` returns its whole XML, paged. A stored copy is
  labelled with the time it was written and is never used for a form this machine knows
  was deleted. For a table target, the `find_references` fallback lists the forms that bind
  it as a datasource (base forms only; form extensions, views, maps and code inside forms
  are not covered). Form JSON now carries the XML as `raw` and roughly triples in size;
  stored copies appear after a re-extract and re-index (pipeline order in SETUP_AZURE.md).
- **`d365fo_file(action="modify", operations[], atomic: true)` restores the file when an
  operation fails.** A batch stops at the first failure and keeps what applied before it
  ("4/13 operation(s) applied, failed at #5"), leaving the object half-changed. With
  `atomic: true` it writes back each changed file's bytes from before the call,
  refreshes the provider and the index, and reports "0/N operation(s) applied (K rolled
  back)". The default is unchanged, and its failure text now mentions the option.
  An extension the batch had to create first, because an operation named one that did
  not exist, is not removed: it is left as created, empty and in the project, and the
  reply says so and names the delete that removes it.
  `atomic` is a top-level batch option, not published in the schema (which sits at its
  token budget), and it is not passed on to the operations.
- **`naming.prefixSource=as-given`: the server renames nothing** (#1134). `none` dropped
  the prefix but still rewrote every extension's token to the model name, so a team whose
  token is an abbreviation (`VendTable.ABC` in model `ContosoCore`) got `VendTable.ContosoCore`
  and `VendTableTable_ABC_ContosoCore_Extension`. With `as-given` (env
  `EXTENSION_PREFIX_SOURCE=as-given`) every name is written as passed: objects, members,
  extension elements and classes, with no prefix, suffix or token, and nothing inferred
  from the model. A name that cannot be an AOT name is refused with the reason instead of
  completed (an element extension without `<Base>.<Token>`, a class extension not ending
  in `_Extension`, invalid characters, more than 81 characters). `validate_object_naming`
  and `prepare` check only that structure. The prompt's CoC naming rule,
  `get_workspace_info`, `doctor` and the cross-model refusal point to the project's
  instruction file. `generate_object` says its derived class names carry no token. See
  [Names exactly as given](docs/CUSTOM_EXTENSIONS.md#names-exactly-as-given).

### Fixed
- **Kernel EDTs were refused as "does not exist"** (#1179). `RecId`, `UserId`,
  `DataAreaId`, `ValidFromDateTime`, `TimeOfDay` and the other EDTs the X++ runtime
  defines have no `AxEdt` file, so the bridge's field guard refused `add-field` with
  "extended data type 'UserId' does not exist — nothing was written",
  `generate_object(scaffold)` refused to write such a table, `validate_code(references)`
  reported `<ExtendedDataType>UserId` as an error, and `get_object_info` advised indexing a
  file that cannot exist. Fields on `TimeOfDay`, `FieldId`, `TableId` … were also typed
  String. One evidence-based list (`src/knowledge/kernelEdts.ts`, 83 names: every EDT
  shipped fields or EDTs use that `readEdt` cannot resolve, with the base type all their
  fields agree on) now answers those paths, mirrored in the bridge and kept equal by a
  parity test. The bridge also writes `Time` fields and EDTs, which it could not before.
- **`update_symbol_index` left a changed form's datasources and patterns stale.** It wrote
  only the form's symbol row; it now writes everything the full build writes for a form,
  and removing a form removes its datasource, pattern and stored-XML rows.
- **Re-adding a table element that exists failed the call or the batch.** The bridge's
  table `AddField`, `AddIndex`, `AddFieldGroup`, `AddFieldToFieldGroup` and
  `AddRelation` added without checking the name, so an element that existed failed
  inside the SDK ("already exists among elements") and stopped the `operations[]` batch
  it was in. Table create always writes the five Auto field groups, so a follow-up
  `add-field-group AutoReport` always collided. Each now answers as a skip, nothing
  written, with the reason and the operation that changes the element. The index,
  field-group and relation wrappers report it as "⏭️ NOT written" (the field paths
  already did). The XML index fallback's "✅ already present" is a skip too, and the
  valid-time-state and relation-property follow-ups no longer run after a skip. An
  `add-field-group` with `fields` on a group that exists puts the missing fields into
  it instead of dropping them, so `add-field-group AutoReport` with fields does what it
  asked for.
- **An EDT that extends an enum EDT had no enum.** The base-type inference from
  `extends` left enum parents alone, so `extends: "NoYesId"` wrote a string EDT. And
  neither writer could set the enum at all: the bridge's `SetAxEdtProperty` had no
  `enumType` case (reported unsupported) and `generateAxEdtXml` never wrote
  `<EnumType>`. An enum parent now gives `edtType: Enum` and the parent's `enumType`
  (bridge `readEdt`, then the index chain), an explicit `edtType: Enum` without an enum
  gets the parent's, and both writers write `<EnumType>` after `<TableReferences />`,
  as all 1,512 shipped children of enum EDTs do.
- **A value the bridge rejected was written anyway by the XML template.** When a bridge
  create threw, create fell back to the template, also when the bridge had validated a
  value and refused it ("'RegularTable' is not a valid TableType"). The template wrote
  the same value unchecked, and the invalid object reached disk with only a "Written by
  the local XML template" note. Such rejections (`-32602` with "is not a valid" or
  "Invalid …") now stop the create with the bridge's message. Other bridge failures,
  such as a model its provider does not know, still fall back as before, and so does
  the field EDT check: the provider reports kernel EDTs (`RecId`, `UserId`,
  `ValidFromDateTime`, …) as missing, so its "does not exist" is not proof that the
  input is wrong. Such a rejection also no longer
  gets the dispatcher's "bridge errored … re-run once the bridge is healthy" note: the
  bridge answered, it is the input that was wrong.
- **`undo` and `delete` left the element's compiler-metadata copy behind.** The copy at
  `<Package>\XppMetadata\<Model>\<AxType>\<Name>.xml` was removed only by the phantom
  prune of this server's incremental build, so a Visual Studio build or a packaging step
  in between kept the deleted element in the manifests. Both now remove the copy when
  they remove the source, by the prune's own rule, and drop the copy's type folder if
  that left it empty.
- **`undo` deleted a whole object that was merely uncommitted.** Inside a git work tree,
  any untracked file was deleted, so an undo after a bad modify of an object from an
  earlier session (common where objects are committed only at PR time) removed the
  object itself, with no backup to restore and its `.rnrproj` entry left dangling. An
  untracked file is now deleted only when this session created it, the rule the
  non-git path already applied. Otherwise undo refuses and says why. The tables, forms
  and report objects `generate_object(scaffold)` writes to disk are now recorded as
  created too, so undo can still delete them (it could not outside git before).
- **TTS001 warned on replace-code fragments and never reached extension classes.** The
  write-time check counted `ttsbegin`/`ttscommit` in the text sent, so adding a line
  after `ttsbegin;` in a balanced method warned "ttsbegin × 1, ttscommit × 0". For a
  `replace-code`, TTS001 now stays only when the edit changes the balance between
  `oldCode` and `newCode`. Separately, a method sent to an extension class was wrapped in
  a synthetic class header whose line the rebase dropped, together with the TTS001 that
  sat on it. That violation is now kept on line 1 of the code sent.
- **COC004 reported `next` inside `try`, `finally` or `using` as conditional.** Any
  block deeper than the method body counted as conditional, so CoC methods the compiler
  accepts (`next insert()` inside `try … finally`, `return next insertFromForm()` inside
  `using`) were refused as SYS10028 errors. Only blocks whose header branches or loops
  (`if`, `else`, `while`, `for`, `do`, `switch`, `case`, `default`, `catch`) now make
  `next` conditional, also when the header spans several lines (`if (a` / `&& b)` / `{`).
  Across 3,193 shipped CoC classes that call `next`, COC004 fell from 189 hits to about
  120. The rest are `[Replaceable]` base methods and data source overrides, which need a
  lookup of the target method.
- **A multi-line `replace-code` always missed in the bridge.** The bridge matches with
  `Contains` against method source read through `IMetadataProvider`, which keeps the
  file's CRLF, while clients send `oldCode` with LF. Every multi-line edit therefore
  fell through to the XML writer with a "bridge declined" note (168 of 176 in one
  project's sessions, against 3 of 181 single-line ones). `oldCode` and `newCode` now
  reach the bridge in the line endings of the file on disk, which also keeps inserted
  code in the file's own style.
- **An already-applied `replace-code` counted as applied in a batch.** Its "no change
  needed" answer returned before the outcome was marked skipped, so `operations[]`
  reported it in "N/N operation(s) applied" and in the "verified on disk" trailer for a
  write that never happened. It is now counted as skipped, as a bridge skip is.
- **Every modify warned "overwrite: IGNORED" although nobody passed it.** MCP clients
  send the schema's published defaults, so `overwrite: false` arrived on each call and
  the silent-drop guard answered "not a recognised d365fo_file parameter … Re-run with
  the correct parameter name(s)" after a call that had succeeded, once per entry in a
  batch. A parameter whose value equals its published default is no longer reported.
  A real value the operation cannot use (`overwrite: true` on modify) still is.
- **`validate_code` accepted any value on a known enum; no check for an update on a
  buffer never selected for update; prefix inference followed a minority prefix**
  (#1164). `PurchStatus::NoSuchStatus` passed as verified once `PurchStatus` existed.
  The references check now reads the value names from the enum's XML and from every
  indexed `AxEnumExtension` of it (plus, for packages shipped without XML, the compiled
  `bin\<Package>_AxEnumExtension.md`) and reports `unknown-enum-value` as an error.
  Over the 312,533 `Enum::Value` uses in shipped X++ it raised 30, every one a .NET enum
  of the same name brought in by a `using` directive, so a source with such a directive
  gets a warning instead; a namespace-qualified `A.B.Enum::Value` and an enum whose XML
  is not on this machine are not checked. New rule SEL011 warns on `buf.update()` /
  `buf.delete()` when every select of `buf` since its declaration lacks `forupdate`,
  `pessimisticlock` and `optimisticlock` — 20 hits over 1.1M shipped CDATA blocks,
  all code paths that throw if reached. And the regular-object sample prefix inference
  reads was the model's first 60 names in (type, name) order, so in a 3,800-object
  `xyz` model with 69 `xyz3PL` names (digits sort first) inference answered `xyz3PL`;
  the sample is now drawn as eight short runs spread over the model's rows.
- **`add-method` and `remove-method` failed on a data entity.** The bridge has no
  data-entity arm for either, so `d365fo_file` modify returned "add-method not supported
  for objectType 'data-entity' via bridge (use XML fallback)" and applied nothing — the
  fallback the message named did not exist. When the bridge declines an object type this
  way, the method is now upserted into (or removed from) the root `<SourceCode><Methods>`
  by the XML writer, with the same doc-comment and indentation pass the bridge path
  applies, and read back before the reply says it landed. `replace-code` already fell back.
  A multi-method `add-method` also stops at the first refusal and reports it, instead of
  summarising a failed write as "Added N methods".
- **`find_references` called the owner of a field or method "not a class".** The hint for
  a form or table name passed as a class also checked the owner of every `Owner.member`
  target, so `SalesTable.SalesId` as a field, or `SalesTable.initFromSalesQuotationTable`
  as a method, came back with "⚠️ Type Mismatch: … is not a **class**" when no class was
  asked for. The hint now runs only for a name looked up as a class.
- **Labels were not compiled (on labelc 7.0.8199.32), behind a green build.** The build
  passed the located csc and SDK tool folders as `-CompilerPath` / `-SdkToolsPath`;
  that labelc lists both in its usage text but does not parse them, so it printed the
  usage text, compiled nothing and exited 0, and new labels kept being reported as
  unknown. The folders now go first on labelc's own PATH, which every labelc version
  searches. A labelc run that reports no compilation result is now a failure instead
  of a success.
- **`run_systest_class` lost the result of a class with failing tests.** SysTestConsole
  exits non-zero when a test fails, and the tool took that for a runner error: it never
  read the XML result the run had written, replied `❌ Tests failed:` with the raw
  console log, and the 5,000-char response cap cut that log mid-stack-trace — on a
  43-test class with two failures, the counts and the second failure never arrived, and
  the eval oracle scored the run as one that never ran. A run that wrote results is now
  reported as `❌ Tests FAILED` from the XML: the counts, then each failure with its
  message, then the passing tests, the path of the result file and the raw log last.
  The tool has its own 12,000-char cap, and its truncation note no longer suggests
  paging parameters it does not have.
- **A default argument that is a call renamed the method on class create.** The class
  split named each method after the identifier before the last `(` of its signature,
  so `void run(TransDate _from = dateNull())` was written as a method named `dateNull`.
  For methods inside the class body, a signature over several lines also lost its
  attribute and every line above that call, with no error. The name and the method start
  now come from the `(` that matches the signature's last `)`.
- **An EDT that extends a real, integer or date EDT was created as a string EDT.** With
  `extends` but no `edtType`, both the bridge and the XML template fell back to
  `AxEdtString`, so `extends: "AmountCur"` wrote a string EDT extending a real one and
  every field built on it was mistyped. The base type now comes from the parent EDT
  (bridge first, then the symbol index). String and enum parents, and parents that
  cannot be resolved, are left to the writers as before. `edtType` in the `AxEdt*` form
  (`AxEdtReal`) also reaches the bridge as `Real` instead of falling through to a string.
- **`find_references` blamed "this server mode" for a missing setting.** Whenever it fell
  back to the name-based search it said "the cross-reference bridge is unavailable in this
  server mode". On a traditional VM the usual cause is a running bridge with no
  cross-reference database configured, since no XPP config names DYNAMICSXREFDB there.
  The reply now tells three cases apart. A bridge that is still starting says so and asks for
  a retry, rather than reporting a configuration problem (#826). A bridge that is not
  connected says so. A bridge running without a cross-reference database says that, with a
  separate line on how to configure one: `D365FO_XREF_DB_NAME` (usually DYNAMICSXREFDB),
  `D365FO_XREF_DB_SERVER` when SQL Server is on another machine, where to set them, and to
  restart the server. Label where-used gives the same reason and advice. For a type the
  name-based search cannot serve (EDT, form, query, view, report), a failed query is now told
  to check the bridge log and a disconnected bridge how to get it running, instead of both
  being told to set `bridge.xrefDbName`. `doctor` now gives
  the same advice. It used to name only the config file, although the `env` block of
  `.mcp.json` takes precedence.
- **Writes without a configured `projectPath` landed in an arbitrary project.** The
  solution-folder scan returned the first `.rnrproj` whose file name contained the model
  name, in directory order. In a solution with one project per feature area of a model
  every project matched, so every create, modify and label write registered into the
  alphabetically first one, and an exact `<Model>.rnrproj` lost to a shallower substring
  match. The scan now returns `<Model>.rnrproj` wherever it sits, or the only project that
  matches, and otherwise no project, as `autoDetectProject` already does when several
  projects share a model. The log names the count and asks for `projectPath`, and the
  create reply says how many projects matched instead of "Could not find .rnrproj".
- **`replace-code` refused an edit that `methodName` made unambiguous.** The bridge
  replaces only inside the named method, but the file-level preflight and the direct-XML
  fallback counted `oldCode` over the whole file: a line such as `ttsbegin;` that also
  occurs in another method was refused with "matches 2 times … or scope the call with
  methodName", although the call already had one. Both now count only inside the named
  method, the class declaration for `classDeclaration`, or the control or data source
  override for `Owner.method`. The fallback also no longer edits a different method
  when the named one does not contain `oldCode`, and `newCode` already present in another
  method no longer turns the edit of the named one into "Nothing to do".
- **`add-enum-value` without a value collided with the enum's first member.** The op
  documents that the next available value is assigned, but the dispatcher sent 0 and the
  bridge wrote it, so the new member duplicated the first one (the member without a
  `<Value>`). xppc reports "Duplicate value '0' detected", and only on a full build. A new
  member of an enum now gets one past the highest value in its XML. Enum extensions keep
  0, which writes no `<Value>`: the platform numbers the members of an extensible enum,
  and most shipped extensions (219 of 278) carry none.
- **KW001 missed reserved-word names on EDT, table and class types and on parameters.**
  The rule only matched declarations whose type was a primitive (`int from;`), so
  `TransDate from;`, `CustTable outer;` and a parameter `(AmountMST sum)` reached the
  build, where xppc names the token after the word instead of the word. It now takes any
  type and also checks parameters. Statements whose first word is reserved (`return
  count;`) and `order by` lists (`asc`, `desc`) are skipped. Across 95,753 shipped and
  ISV class, table and form files it reports nothing. It did find one: the `args-object`
  knowledge example declared `MyOrderTable order;`, and `order` is reserved, so the
  example is now `orderTable`.
- **An incremental build silently removed a data entity's OData actions.** xppc's
  `-incremental` mode rewrites the `bin\Dynamics.AX.<Package>.ODataExtends.runtime`
  entry of every entity it recompiles without its actions, and the AOS reads them from
  there at startup: after any edit to an entity with a `SysODataActionAttribute` method,
  a green build and an AOS restart took every action of that entity out of OData —
  including ones that had worked. A build asked for as incremental now runs as a full one,
  as Visual Studio's does, when it would recompile an entity, entity extension or class
  that declares an OData action, or when the deployed file already lacks one; the result
  says why. A successful build whose file still lacks a declared action no longer reads
  `✅ Build succeeded`, and after an incremental build `restartAos` is withheld until a
  full build has written them.
- **A write said an object outside every `.rnrproj` "will not compile".** xppc compiles
  the whole model folder, project or not; the message now says the object compiles but no
  project shows it in Visual Studio.
- **`run_bp_check` ignored `D365FO_PACKAGE_PATH` and its own `packagePath`.** With no XPP
  config it took the metadata root from the drive scan, which finds
  PackagesLocalDirectory. On a single-root VM whose metadata lives elsewhere (a repo
  folder with the standard packages linked in) xppbp then failed with "No module with
  the name … could be found under the source path". The root is now resolved as
  `build_d365fo_project` resolves it: `D365FO_PACKAGE_PATH` before the drive scan, and an
  explicit `packagePath` over both.
- **`run_systest_class` could not find, or ran a stale, `SysTestConsole`** (#1143).
  Current platforms ship the runner as `Bin\SysTestConsole.17.0.exe`; the tool looked
  only for `SysTestConsole.exe`, so on an install without it no test could run, and on
  an upgraded box that still has one it ran that leftover — on a 7.0.7858 VM it was
  7.0.7452 from December 2024, beside a 17.0 build matching xppc. The highest versioned
  `SysTestConsole.<version>.exe` now wins, the plain name is the fallback, and the
  login and binding-redirect diagnoses read and name the `.config` of the binary that ran.
  The debugger-prompt and per-method notes name that binary too. A versioned runner that
  cannot start (an assembly missing from `Bin`, or a `.config` that cannot log in) hands
  over to the plain one, and the reply says so: on another 7.0.7858 VM the 17.0 runner
  lacks `System.ValueTuple 4.0.3.0` and has the unconfigured template, while the plain
  one beside it runs green.
- **A map listed no fields or method signatures, and most maps no mapped tables.**
  `get_object_info` on an AxMap now renders its declaration, fields and method
  signatures; map methods are indexed (search with `type: "map"`, `get_method_source`,
  and the SQLite body fallback when the XML is unreachable). Table-to-map bindings were
  read only from the map's own `<Mappings>`, which holds 147 of the shipped AOT's
  bindings; the other 1,913 are declared by the tables and are now indexed too. Re-extract
  metadata and rebuild the index to pick them up, or run
  `scripts/backfill-map-mappings.mjs` against an existing index.
- **`bpCheck` and `dbSync` were lost when a build was collected by a later call.**
  A build that outlives its wait window (`wait: false`, or past `waitTimeoutMs`) is
  collected by another call, usually with the model name alone, and that call's
  arguments decided the post-build steps — the BP check and sync the build was
  started with were skipped without a word. The build now records them when it
  starts (as a restart build already did); a collecting call can still add a
  `bpCheck`, and a `dbSync` scope given at the start is kept (tables the collecting
  call names are added to it).
- **A second call waiting on the same build waited out its whole window.** When
  two `build_d365fo_project` calls wait on one build (typically a client that gave
  up on the first call and asked again), whichever sees it finish first consumes
  its state; the other found nothing left to read and polled until `waitTimeoutMs`
  (30 min by default) ran out. It now returns as soon as the state is gone, with
  the same result the first call got when that call ran in this server process —
  the post-build `bpCheck`/`dbSync` still run once — and otherwise says the build
  was collected elsewhere.

## [1.21.0] — 2026-10-15

### Added
- **Optional `trace_d365fo`: measure X++ and SQL time with ETW instead of timer
  code.** Published only when `trace.enabled` is true (`config trace`). `start`
  runs a `logman` capture of the AOS's X++ method and SQL latency events — the
  agent reproduces the scenario itself (`mode: auto`, e.g. through a browser
  extension) or asks the user to (`mode: manual`) — and it stops by itself at a
  time and size limit. `analyze` reads the `.etl` in the bridge binary
  (`--analyze-trace`, its own process): enter/exit paired per thread,
  exclusive/inclusive time, SQL by statement and by caller, statements repeated
  in loops; parameter values are never returned. When no folder is set, or it
  lacks space, `start` lists the drives and remembers the folder chosen. See
  [docs/TRACE.md](docs/TRACE.md). Statements are grouped by their whole text — the
  kernel lists every column, so FROM and WHERE often start past the 300 characters
  shown, and a cut key merged different queries on a table into one "repeated"
  row; the shown text keeps `FROM … WHERE`. The drive list is probed off the event
  loop with the packages-root scan's budget and `D365FO_SCAN_DRIVES` (a dead mapped
  drive cannot stall the server), a relative `outputDir` is refused, a failed
  analysis no longer reads as "analysing" on the retry, a capture whose state file
  cannot be written is stopped at once (`TRACE_STATE_FAILED`), and a capture that
  ended while `stop` was asked is reported stopped, not `TRACE_STOP_FAILED`.
- **No prefix at all: `naming.prefixSource=none` (#1085).** For teams on a
  suffix convention (`CustomerSettings_ABC`). An empty `naming.prefix` never
  meant "no prefix": the server inferred one from the model's objects, then fell
  back to the model name. `none` (env `EXTENSION_PREFIX_SOURCE=none`) skips all
  of it — new objects, fields and methods keep the name as given, `naming.suffix`
  is still appended (and its own underscore no longer trips the naming check),
  and extension elements and classes embed the model name (`CustTable.ABC`,
  `CustTable_ABC_Extension`), since they still need a collision-avoiding token.
  `validate_object_naming` stops asking for a prefix, `generate_object` stops
  warning "No prefix resolved", and `get_workspace_info` / `doctor` report the
  choice (including the model-name class style it forces) (doctor warns when it ignores a `naming.prefix` that is still set). The
  cross-model refusal suggests the model-name extension, modify can auto-create
  a missing `Base_Model_Extension` class, report copies from `generate_object`
  carry the model token trailing (`SalesInvoiceABC`), and the type checks read
  a role suffix before the configured one (`CustomerExportEntity_ABC`).
  `naming.prefix` is no longer marked required; `setup` asks which one you mean
  when you leave it empty. Without the setting nothing changes.
- **`modify-property` sets properties on a form's own controls.** With
  `controlName` (or a dotted `propertyPath`, `"PostButton.NeedsRecord"`), it now
  reaches a control of an `objectType="form"` and a control a form extension
  ADDS — before, it stopped at `<Design>` and at base-form controls through
  `<ControlModifications>`, so setting MenuItemName, MultiSelect or NeedsRecord
  on such a button meant rewriting the whole form XML. The property is written
  on that control in the element order shipped metadata uses for its type (the
  census in `formControlElementOrder.generated.ts`), since the deserializer
  drops an out-of-order element silently (#979); a property the type never
  carries (MenuItemName on a plain Button) is refused, an empty value removes
  the element, and an ambiguous or unknown control name writes nothing. That
  holds for a dotted path too: its first segment must be `Design` or a control
  of the form, so a misspelt `PostButon.Caption` is refused instead of setting
  the form's own caption. A value that is already set is reported as a skip.
- **Optional `axdb_sql`: read-only, live SQL against AxDB on the development VM,
  for debugging.** Off by default, and not published at all until a SQL server
  is configured, so a default install's tool list is unchanged. Setup offers it
  only on a classic AOSService VM whose `AosService\WebRoot\web.config` names
  the AOS database server (`DataAccess.DbServer`; the database is
  `DataAccess.Database`, AxDB when it is absent), proposing those values; UDE
  skips it, and `d365fo-mcp config sql` configures it by hand.
  The bridge runs it with Windows authentication over an encrypted connection,
  opened on demand. Actions: `contract`, `status`, `schema` (columns, keys,
  defaults of a physical table) and `query` (one parameterized SELECT, bounded
  rows and bytes, counted cell by cell as the rows stream in; a capped answer
  cancels the rest of the result set instead of reading it to the end). Two guards, because the dev-VM account is normally sysadmin:
  the statement must be exactly one SELECT on the ScriptDom syntax tree, and
  every operation runs in a transaction that is always rolled back. Catalog
  reads are limited to database-scoped sys views (no `sys.sql_logins`,
  server principals or DMVs). No result cache, no replay, no retry. Excluded
  from `read-only` mode. See [docs/AXDB_SQL.md](docs/AXDB_SQL.md).
- **`add-field` on a view.** `modify` had no view path: `dataField` + `dataSource`
  (the natural guess — it is the data-entity shape) was refused as data-entity
  only, and `fieldType` reached the bridge, whose AddField resolves tables only, so
  it failed with "Table or table-extension not found" and blamed a same-session
  create. It now writes an `AxViewFieldBound` — `dataSource` (a data source of the
  view, case-corrected against the ones the view declares), `dataField` (defaults
  to `fieldName`), optional `fieldLabel` — in the shape 25,946 of the 28,493
  shipped bound view fields use. `prepare` and the op-spec describe the view
  contract instead of the table/entity one.
- **`add-data-source` takes `insertIfEmpty` on a form or form extension.** The
  bridge's AddDataSource has no such property, so a new data source always kept
  the platform default (Yes), while the VS designer writes `<InsertIfEmpty>No` for
  one — the usual choice for a joined, read-only source. `insertIfEmpty=false`
  writes it where all 12,798 shipped occurrences sit (every one of them `No`;
  Yes is never serialized), `true` removes it. The data source's `<Fields>` list
  stays empty: the designer fills it on save, but Microsoft ships a view data
  source with an empty one whose controls bind to its fields, so it is not needed.
  When a data source of that name is already there (the bridge skips the add),
  it is set on that one, which is the only way to set it on an existing data
  source. If it cannot be placed, the call fails and says that the same call,
  retried, finishes it. On any other type, data entities included, it is
  refused before anything is written. The existing data source is found whatever
  the case of the name (as the bridge's skip does), and the reply credits the XML
  writer when that is what changed the file.

### Changed
- **`build_d365fo_project` no longer carries the multi-model build queue (#1122).**
  Building referenced models has been switched off for a while and the queue
  could not form, but its result branch would have skipped `bpCheck`, `dbSync`
  and the last-build note had it ever run. The queue is removed; a
  `buildReferencedModels` argument from an older client is still ignored, and a
  full build now reports itself as `full build`, not `full build (target),
  incremental (deps)`.
- **Code comments are written in English.** Neither the system instructions nor
  the knowledge base said which language a `//` or `///` comment is in, so an
  agent talking to the user in Czech often commented the X++ in Czech, and
  nothing caught it (xppc and BP never check the language of a comment). Both
  now say: always English, whatever language the conversation is in, and
  another language only when the user explicitly asks. A comment explains what
  the code below it does and why, not the syntax. Templates were already English.
- **Every `.rnrproj` write is bounded by the configured solution roots.**
  `d365fo_file(action="project")` refused a project outside them, while
  `create`'s `addToProject` — and modify, labels and generate_object
  registration — wrote whatever `.rnrproj` it was given, so `add-object` refused
  the very project `create` had just registered objects into. They now share the
  bound; a refused registration is reported and the object is still written.
  The folder of a configured `workspace.projectPath` / `D365FO_PROJECT_PATH`
  counts as a root, a project activated with `get_workspace_info(projectPath=…)`
  does not — set `workspace.solutionsPath` to the folder holding your projects.
  That switch now says so at once (new objects are written but not added to the
  project) instead of leaving it to a "failed to add to project" on every later
  create. Activating the project the server itself detected keeps its root.
  `delete` still removes its own entry from any project listing it, since a
  dangling include stops the project loading.

### Fixed
- **A boolean written as text in the config file was always on.** A hand-edited
  `"enabled": "false"` (or `"no"`, `"off"`, `"0"`) is a non-empty string, and the
  projection onto the environment read it by truthiness — so, for example,
  `sql.enabled: "false"` published `axdb_sql`. Text is now read the way `.env`
  values are (`true`/`1`/`yes`/`on`), for every boolean setting. `doctor`'s
  `sql.enabled` check reads it the same way and, like the server, lets a variable
  set in the real environment outrank the config file.
- **`update` left an old bridge binary in place when the bridge's sources changed
  (#1115).** It judged the bridge only by whether the exe survived, and `git pull`
  never touches `bin\Release` while `npm install -g` never touches the data
  directory, so the rebuild was offered as "recommended after a D365FO version
  upgrade" and the server could run new TypeScript against an old bridge without a
  word. Every bridge build now writes `D365MetadataBridge.sources.json` next to the
  exe (an MSBuild target, the same source hash `bridgeAttest.mjs` computes);
  `update` requires the rebuild when that stamp is missing or differs from the
  sources, `doctor` warns, and `setup` defaults to rebuilding such a bridge. A
  bridge built before the stamp existed is asked about once. The D365FO-upgrade
  prompt is unchanged for a bridge that matches its sources.
- **`trace_d365fo(action="analyze")` refused when the bridge had not started.** The
  analysis runs the bridge binary as a separate `--analyze-trace` process and needs no
  D365FO assembly, but it took the binary's path from the running bridge only, so a
  bridge that failed to start (no packages path, a cold-VM timeout) meant
  `TRACE_BRIDGE_UNAVAILABLE`. It now falls back to the binary the server would start:
  the configured `bridge.exePath`, else the first built candidate.
- **`add-control` puts a control where it was asked, and moves one that exists.**
  On `objectType="form"` `previousSibling`/`positionType` were dropped (the bridge
  appends to the parent), and an existing control could not be moved at all:
  add-control again answered "already present — skipped" with a ✅ and
  modify-property refuses `PositionType`/`PreviousSibling`. Display-method fields
  added to a custom form stayed at the end of their group. A control the file
  already defines is now moved (same parent; by order, or by the envelope's
  position pair on a base-form parent) and never added a second time. A position
  that cannot work (unknown `positionType`, a `previousSibling` outside the parent)
  is refused before the bridge writes the control, the design-root names the
  bridge accepts (`FormDesign`, `Root`, `<Form>Design`) work for placement too,
  and a move or refusal the bridge took no part in no longer reads as
  "applied via IMetadataProvider.Update()" / "Bridge operation failed". A move
  names the creation arguments it did not apply (`controlType`,
  `controlDataSource`, `controlDataField`, `controlLabel`) instead of dropping them
  silently, and is not refused by the DataGroup or pattern pre-flight over them;
  "already on the form" names the parent the control is really in.
- **`doctor` said nothing when `axdb_sql` was missing because `sql.enabled` was
  off.** The tool is published only when `sql.enabled` is true and `sql.server`
  is set. The wizard writes both, but a hand-edited config can carry the server
  alone, and then `axdb_sql` is simply absent. `doctor` now warns about it for
  the root config and for each instance, and names the fix.
- **`axdb_sql` refused `maxRows` and `parameters` a client sent as text.** The
  MCP inputSchema declares only `action` (the strict schema is the contract), so
  a client has no type for the other parameters and may send `maxRows: "50"` or
  `parameters` as a JSON string, which failed with "expected number, received
  string". Those two are now read back from text; limits still apply, and a
  parameter's value is never converted (an `int` sent as `"5"` is still refused).
  Blank text counts as omitted, and a whole number written `"1e3"` or `"50.0"` is
  read as one.
- **`build_d365fo_project(bpCheck: true)` could return megabytes.** The build
  result is uncapped, and the BP section was the whole `run_bp_check` text: on a
  model with ~5,300 warnings, 2.7 MB in one result, past what an MCP client shows
  inline. Past 12,000 characters the section is now a summary — the verdict,
  xppbp's own Errors/Warnings totals, findings counted by rule (top 25) and the
  first 15 — and the complete text is saved next to the build log
  (`<log>.bp.txt`); `run_bp_check` still returns it in full. The summary leads
  with xppbp's totals because the parser counts only BP rule lines (not
  CodeAnalysis ones), so its own count can be lower. Error rules and error
  findings come first whatever their count — one error among thousands of
  warnings is the finding that fails a pipeline — and `run_bp_check`'s
  label-compile caveat is kept.
- **`labels(action="update")` with only en-US overwrote every other language
  with English, and every developer comment with the default (#1105).** Update
  writes each existing language folder; one with no supplied translation got the
  en-US (last-resort) text, and every written label got `description`'s default
  (the VS project name, else the labelFileId) as its comment. Now, for a label that
  already exists in a folder, update writes the text only where the call supplies
  a translation (exact, parent or regional match) — a folder that would only get
  the fallback keeps its text, unless that text is a copy of the current en-US
  text, which follows the update. Only en-US counts as a copy source: when a call
  leaves en-US out, en-US is never taken for a copy of the language it supplies,
  although two languages often share a word (Status, Name, Filter). A genuine
  translation that reads exactly like the old English cannot be told apart from
  such a copy, and follows it too. Update replaces the comment only with a
  `comment`, `defaultComment` or `description` the call states, and adds none to
  a label that had none; text and comment come from the same entry when a locale
  is given twice. The reply lists
  the kept folders with their text (bulk mode too). A folder where the label is
  missing still gets it, and create is unchanged.
- **Modify no longer leaves `.backup-*` files for calls that changed nothing.**
  Outside git the pre-modify copy was taken before the operation was validated,
  so every refused call left a copy of an unchanged file beside the AOT source —
  on a TFVC workspace, a pending add each. The copy is still taken first, and is
  now removed when the call ends without changing the file: a refusal, a skip,
  or a success that changed nothing, such as a value that was already set. A
  file created in the same session gets none (undo deletes it), so `create` with
  `operations[]` no longer leaves one per operation. `createBackup=true` now
  names its copy in the response (and, like the forced copy, it is removed when
  the call left the file unchanged). `insertIfEmpty` on a type other than a form
  is refused before anything is written.
- **`undo` described a non-git workspace wrongly.** The schema said "untracked →
  deleted" and the forced-backup note said undo "would not work here". Outside git
  undo deletes a file `create` made in this server session and refuses everything
  else; both texts now say so.
- **The solutions-path scan could pick a project of another model.** With no
  project resolved from the workspace, the `workspace.solutionsPath` scan took
  the first project in disk order. A projects folder that also held one stray
  project of another model — scanned first, the only one of its model — had that
  project selected, its model registered as custom, and every new object of the
  configured model registered into it, failing that project's build. A configured
  `modelName` now limits the pick to that model's projects; if the folder holds
  none, nothing is selected and the server says so.
- **Wrong headings and progress labels.** `create` with `operations[]` headed its
  results `d365fo_file(action="modify")`; `undo`, `delete` and `project` calls
  showed "📁 Creating …" while they ran.
- **`workspace.projectPath` / `D365FO_PROJECT_PATH` pins the project again.**
  The config file loads its settings as `D365FO_*` environment variables, but
  `getProjectPath()`, `getSolutionPath()` and `get_workspace_info` read only the
  `.mcp.json` context — so the documented "Pinned .rnrproj file" setting did
  nothing: `Project : (not detected)`, and no write could register a file in the
  project. Both are read now, the environment first (the order `getContext()`
  already used), and the top-level `context` block of `.mcp.json` as well as
  `servers.context`; the same holds for `workspace.solutionPath`. A pinned path
  also outranks a detected one in the context snapshot, as it does for writes.
- **`d365fo_file(action="create")` keeps an extension class name that already
  carries the model's token after its base.** `SalesTableMcpCreditHold_Extension`
  with `[ExtensionOf(tableStr(SalesTable))]` was written as
  `SalesTableMcpCreditHoldMcp_Extension` — the token was only looked for at
  either end of the name — and a delete + re-create renamed it again, so the name
  a task asked for could not be written through the server at all. The base named
  in `[ExtensionOf]` (or `properties.baseClass`) now decides: base, then the
  token as its own word, means already prefixed. Without a stated base the
  symbol index stands in: the longest known table/class/form/view/query/entity/map
  the token follows is the base, and with none known nothing changes.
  `validate_object_naming`, `prepare(mode="create")` and create all derive the
  base the same way, and try the same tokens (the learned infix and the raw
  prefix), so they predict and write the same name. A stem that is itself a known
  object is its own base: `AgreementAutolinkHelperSalesLine_Extension` under the
  token `Sales` is not read as `AgreementAutolinkHelper` already prefixed, which
  matters for model names that are ordinary D365 words (Sales, Invent, Tax,
  Ledger) and most under `naming.prefixSource=none`. Found by the model ×
  MCP benchmark (`ref-credit-hold-extension`), where it cost three with-MCP runs
  a check the runs without MCP passed.
- **Form and form-extension XML passed as `xmlContent` gets the metadata
  namespace.** Written without `xmlns="Microsoft.Dynamics.AX.Metadata.V6"`, an
  `AxFormExtension` builds clean and then fails xppbp ("Error reading
  FormExtension … not found"); create now adds it to the root and `xmlns=""` to
  the grandchildren — the layout every one of the 10,530 shipped `AxForm` /
  `AxFormExtension` files has (no other root type carries the namespace) — and
  says so in the response. Matched pair on the benchmark's own files: as written,
  2 xppbp errors; fixed, 0.
- **A label could land in English in a language folder, without a word.**
  `labels(action="create")` looked up each existing language folder's
  translation by exact, case-sensitive name, and fell back to the en-US text
  for anything else — so `it` for an `it-IT` folder, `it-it`, and above all
  `de-DE` for the bare `de` folders Microsoft's own models use all wrote
  English, listed as written with nothing saying it was a substitute. Locales
  now match case-insensitively (`it_IT` reads as `it-IT`; the exact spelling,
  then the first case variant, wins), then fall back along the target's parent
  chain (`it-IT` → `it`; `zh-Hant-TW` → `zh-Hant` → `zh`), then — for a
  bare-language folder — to the one supplied regional translation of that
  language (`de-DE` → `de`; two candidates such as `de-AT` and `de-CH` fall
  through, and a sibling region is never used), and only then to en-US or the
  first supplied translation. Each parent or regional fallback is reported on
  its own line, the last-resort ones in one line per source, and bulk mode
  (`labels[]`) forwards those lines instead of dropping them.
- **`get_workspace_info` no longer waits 5 s for a `.rnrproj` scan it does not
  need.** When `D365FO_MODEL_NAME` or the config names the model, the first call
  answered only after the background project scan — and with the server started
  in a folder that holds no `.rnrproj` (a package folder, a CLI session outside
  the solution), that scan fell back to every package under
  PackagesLocalDirectory (7.5 s on the dev VM, nothing found), so the call hit
  its 5 s cap on every session. It now answers at once (0.2 s, measured) and
  reports the project as still being detected; the scan finishes in the
  background. When nothing names the model the call still waits, since the scan
  is how the model is found. The fallback scan itself now covers only the
  package whose descriptor declares the detected model instead of the whole
  root, so it also holds when the package and model names differ (#1086).
- **The form element-order check no longer reports an empty element as unknown
  (#1093).** Microsoft's own `CustInvoiceJournal.ApplicationSuite_Extension`
  (ApplicationSuite 10.36) writes an empty `<Items />` on a string control, so
  the shipped-metadata census failed on that VM, and a form write carrying the
  same element got a warning about a value the platform would ignore. An empty
  element carries no value, so it is no longer an `unknown` finding; one with
  content still is, and the blocking `order` check is unchanged.
- **The bridge build command the CLI prints failed in Windows PowerShell 5.1.**
  `doctor` and `update` suggested `cd "…\D365MetadataBridge" && dotnet build -c
  Release`, and the bridge's "executable not found" error a relative
  `cd … && …`. PowerShell 5.1 — the default shell on D365FO VMs — rejects `&&`
  as a statement separator, so the suggested fix failed exactly where it is
  printed. Both now name the project in a single `dotnet build` invocation
  (`dotnet build "<repo>\bridge\D365MetadataBridge\D365MetadataBridge.csproj"
  -c Release`, plus `-o` for an npm install), which runs from any directory in
  any shell.
- **Creates into a model whose package has a different name reported failure
  (#1086).** The C# bridge built the reported path as `{Model}\{Model}\Ax…`, so
  for package `Enhancements` holding model `Sales Integration` it named a folder
  that does not exist. The object itself was written correctly, but the server
  checks, indexes and adds to the `.rnrproj` the *reported* path, so the create
  came back as "the file is NOT on disk after a reported success". The bridge now
  looks up the package from the model descriptor. The on-disk fallback that
  finds which model an existing object belongs to had the same `{pkg}\{pkg}`
  assumption and now walks the model folders.

## [1.20.0] — 2026-10-02

### Added
- **`naming.extensionClassStyle` / `EXTENSION_CLASS_NAMING_STYLE` accepts a new
  value, `prefix-leading`.** `prefix` and `model-name` both put the token right
  before `_Extension` (`CustTableCr_Extension`); some conventions instead lead
  the class name with it (`CRCustTable_Extension`) — the Avanade D365FO
  Development Guidelines are one, and neither existing value can express it.
  `validate_object_naming` and `get_workspace_info` recognise and render the
  new style; `d365fo_file(action="create")` and `normalizeObjectName` write it,
  including converting a name written under the trailing `prefix` style
  instead of double-prefixing it. The prefix is matched only as a separate
  PascalCase word, with one derivation shared by the writer and the validator, so
  a base ending in the same letters keeps them (`Le` + `SalesTable` →
  `LeSalesTable_Extension`), and a camelCase base is upper-cased behind the prefix
  (`CtsoWhsWorkExecute_Extension`) so re-running stays stable. Element extensions are unaffected — the new
  style only applies to CoC classes, since Microsoft's own dot-notation shape
  (`Base.{Infix}Extension`) cannot lead with the infix.
- **Edit an existing data entity in place, and set AllowEdit and IgnoreEDTRelation on
  table fields.** `d365fo_file(action="modify", objectType="data-entity")` now supports
  `modify-property` for `ConfigurationKey`, `PrimaryCompanyContext`, `CountryRegionCodes`,
  `SingularLabel` and the Yes/No entity properties (`IsObsolete`, `AllowArchival`,
  `AutoCreateDataverse`, `EnableSetBasedSqlOperations`, `ValidTimeStateEnabled`, alongside the
  ones the bridge already handled). It writes one top-level property per call, in the
  serialised element order measured over shipped entities. A nested path is refused, and
  `Modules`, `OperationalDomain` and `SubscriberAccessLevel` are refused because their values
  are not validated here; `EntityCategory` must be one of the enum's values. Space-indented
  entity and table files are edited too. `add-data-source` adds an embedded, joined query datasource
  (`joinField`, `relatedField`, `linkType`, `dataSourceReadOnly`) and `add-field` a mapped
  field (`dataField` + `dataSource`). These used to fail with "Unknown AxDataEntityView
  property" / "add-data-source not supported for objectType 'data-entity'" and ended in a
  hand-edited file. Entity `create` now also honours `isReadOnly`, `tags`, `configurationKey`,
  `primaryCompanyContext` and `surrogateKey` (a `SourceKey` field mapped to `RecId`, as
  shipped entities name it), lists any `properties` key it does not read instead of dropping
  it silently, and says when `dataManagementEnabled` writes a staging-table reference that
  nothing creates. `dataManagementEnabled` now accepts `"Yes"` / `"true"` as well as `true`,
  like the other Yes/No properties. Table `create` accepts `fields[].allowEdit` and
  `fields[].ignoreEdtRelation`, and `modify-field` accepts `fieldAllowEdit` and
  `fieldIgnoreEdtRelation` (for `BPErrorTablePrimaryKeyEditable` and `BPErrorEDTNotMigrated`).
  A table field given only `enumType` is now an enum field (it became a string field through
  the bridge).
- **Tables get "Subscriber access level", as Visual Studio creates them
  (#1073).** A new regular table now carries
  `<SubscriberAccessLevel><Read>Allow</Read></SubscriberAccessLevel>`, which
  VS writes on every new table. TempDB/InMemory tables get none — a choice
  rather than a measured rule, since about a quarter of shipped temporary
  tables carry the element, the same share as regular ones. The property
  can be set on create (`properties.subscriberAccessLevel`: `"Read=Allow,Create=Deny"`,
  `{ "read": "Allow" }` or `"None"`) and with
  `modify-property propertyPath="SubscriberAccessLevel"`; an invalid value is
  refused before anything is written. Table reads show
  it together with `AllowRowVersionChangeTracking`. It holds one child element
  per permission, so the scalar property writer could neither express nor place
  it, and the name was dropped. `AllowRowVersionChangeTracking` stays opt-in:
  it is not a Visual Studio default. The regular-table eval goldens now include
  the element.

### Fixed
- **Extension-class names under the `prefix` and `model-name` class styles now
  match the infix / model token only as a separate PascalCase word. This changes
  the name existing `prefix`-style users get for some bases.**
  - A base whose last letters spelled the infix was read as already prefixed and
    never got one: with prefix `Le`, `SalesTable` was written as
    `SalesTable_Extension`; it is now `SalesTableLe_Extension` (likewise `Ne` +
    `SalesLine` → `SalesLineNe_Extension`). Names that really end in the infix
    (`CustTableCtso_Extension`, `CustTableCTSO_Extension`) are kept as before.
  - A bare base that begins with the infix as a word was also read as already
    prefixed: `ProjTable` under prefix `Proj` gave `ProjTable_Extension`, and is
    now `ProjTableProj_Extension` (also `TaxTrans` + `Tax`, `CRMTable` + `Cr`).
    A full name you pass already ending in `_Extension` (`ProjTable_Extension`)
    is still kept as given — from the name alone it cannot be told apart from a
    prefixed one.
  - `model-name` style no longer cuts a base whose last letters spell the model
    token (`SalesTable` under model `Able` was written `SalesT_Able_Extension`).
  - `validate_object_naming` derives the base by the same rule, so it no longer
    accepts `SalesTable_Extension` as carrying the infix `Le`.
  - A class-extension skeleton created without `properties.baseClass` derived its
    `[ExtensionOf(classStr(…))]` target with a regex that only fit the
    `model-name` shape — `CustTableCtso_Extension` targeted itself. It now uses
    the same base derivation for all three class styles.
- **`labels(action="rename")` is now held to the cross-model write guard.**
  `labels(action="create")` refused to write a label into another model's
  label file, but a rename of a label in that same file went through and
  rewrote it. The rename now gets the same refusal (also for `dryRun:true`),
  and the same configuration (`D365FO_CROSS_MODEL_WRITE_MODELS`,
  `D365FO_ALLOW_CROSS_MODEL_WRITE`) allows it, with a note on the result.
  References the rename finds through `searchPaths` are held to the same
  guard: a file in another model, or outside every package root, refuses the
  whole rename before anything is written.
- **`labels(action="rename")` no longer creates a duplicate label ID.** In a
  `.label.txt` without a BOM, an ID on the first line was invisible to the
  "target already exists" check, so renaming another label onto it left two
  declarations of the same ID (and renaming that first-line label itself
  answered "not found"). The checks and the rewrite now read the file the same
  way. The rename also keeps the file's BOM as it was instead of adding one.
- **`find_references` without the xref database no longer drops calls written
  in a different letter case or with a space before the parenthesis.** X++
  identifiers are case-insensitive, so `this.validatewrite()` and
  `this.validateWrite ()` call `validateWrite` — the index lookup matched them,
  then an exact `validateWrite(` text match threw them away. The same applies
  to instantiations (`new mycontroller ()`). The match also no longer takes a
  longer name ending in the target (`revalidateWrite(`) for a call, and a
  call found both in the index and in the declaring type's file is listed once.
- **`web.config` / `SysTestConsole.exe.config` settings are read as XML reads
  them.** A previous `Infrastructure.HostUrl` kept in a `<!-- … -->` comment
  above the live one was taken as the AOS address by `restartAos` without an
  `aosUrl`, and the SysTest data-access check read commented-out entries too.
  That check also missed an entry written `value="…" key="…"` and compared
  `&amp;` undecoded. Both now go through one reader (`src/utils/appSettings.ts`)
  that skips comments, accepts any attribute order and quote style, decodes
  entities and reads only `<appSettings>`.
- **A source changed while a build was running no longer comes back as
  compiled.** Whether a finished build result still describes the disk was
  measured from when the build *ended* — written only after runtime metadata
  regeneration (and the AOS restart, when asked for). A file edited during
  the compile or the "finalizing" phase (~40 s on a real VM) was older than
  that, so the next call collected "✅ Build succeeded" for sources xppc never
  saw. It is now measured from when the build started; the build's own
  outputs (`bin`, `XppMetadata`, and labelc's `Resources`) are not counted.
- **labelc no longer runs on every build of a model whose label file has
  its own name.** The "are the label assemblies current?" check looked for
  `Resources\<model>.dll`, but labelc writes one assembly per label file
  (`Resources\<LabelFile>.dll`). A model such as `VLTBase` with label file
  `VLTLabel` never had the file it looked for, so every build recompiled
  its labels and rewrote `Resources`.
- **Table info without the C# bridge no longer answers "not found" for
  standard tables.** The symbol-index fallback rejected every row whose
  recorded file path did not exist on this machine, but the index records the
  path it was built at: a CI build agent for the shipped index, or an older
  UDE version folder after an upgrade. So `CustTable` and every other standard
  table came back "not found" although the index held the full field list. A
  row now counts as stale only when the table's folder is present here and the
  file is not, which is the rolled-back object the check was written for. Table
  names also resolve case-insensitively (#1071).

## [1.19.1] — 2026-09-30

### Fixed
- **`d365fo-mcp update` no longer fails on Windows when it renames the
  installed package.** npm replaces a global package by first renaming its
  folder under `%APPDATA%\npm\node_modules`. The update started npm from inside
  that same folder, and Windows does not rename a folder that is a running
  process's working directory, so npm stopped with `EBUSY`/`EPERM`. npm now
  runs from the home directory. If the install still fails, the command says
  that a running MCP server can also lock the folder.

  **Updating from 1.19.0 or older:** `d365fo-mcp update` still runs the old
  code, so it fails once more. Install this release by hand. Close VS Code /
  Visual Studio first if they run the MCP server, then start npm from any
  folder outside the package:

  ```
  cd C:\
  npm install -g d365fo-mcp@latest
  ```

  From 1.19.1 on, `d365fo-mcp update` works again.

## [1.19.0] — 2026-09-29

### Added
- **`build_d365fo_project` can restart the local AOS after a successful build**
  (`restartAos: true`, off by default). A build can succeed while a new object,
  for example a menu item, is still missing in the browser until the AOS is
  restarted. With `restartAos` the tool does that restart itself, once
  compilation, runtime metadata and any requested DB sync have succeeded. It
  restarts only the one local IIS `AOSService` pool or IIS Express instance that
  matches the environment URL, then waits until the AOS answers again. The URL
  is `aosUrl`, or on a classic VM `Infrastructure.HostUrl` from
  `AosService\WebRoot\web.config` (UDE needs `aosUrl`). When the match is
  ambiguous or the restart can't be confirmed, it says so instead of guessing,
  and collecting the result later never restarts again. If the server exits
  before the restart stage, the next build releases its reservation; only an
  exit during the restart itself needs a manual check. See `docs/AOS_RUNTIME_RESTART.md`.
- **`d365fo_file(action="project")` manages Visual Studio projects.** The server could
  add objects to an existing `.rnrproj` but not make, remove or re-populate one, so a new
  ticket started with a hand-written project file and a hand-edited `.sln`. One action,
  picked with `params.operation`:
  - `create` writes `<projectsRoot>/<name>/<name>.rnrproj` (BOM + CRLF, fresh GUID, build
    tasks version taken from a sibling project) and registers it in the solution — a
    shared `<Model>.sln` (with `dependsOn` written as `ProjectDependencies`) or a new
    per-project `.sln`, detected from the folder; an undecidable layout stops and asks.
    It is configured for every configuration the solution declares, mapped the way its
    existing projects are. The new project becomes the active one, and a project made
    for another model keeps the write anchor on the workspace's own model.
  - `delete` takes a project out of its solution (entry, configuration and dependency
    lines) and, with `removeFiles`, deletes only its own files. A folder holding anything
    else, or a project no solution lists, is refused. Model metadata is never touched.
  - `add-object` / `remove-object` register existing objects in, or unregister them from,
    a project (up to 20 per call, objects of its own model only), including label
    files (`objectType="label-file"`, add only). The files stay; removing the last reference needs `allowOrphan`.

  Nothing is overwritten, and the folder must already look like a projects folder.
  Contract: `get_knowledge(kind="op-spec", topic="project")`.

### Fixed
- **`d365fo_file(action="project")` checks an explicit label-file `languages` list
  against the files on disk.** `add-object` with `objectType: "label-file"` and a
  `languages` list wrote an entry for every listed language without looking for its
  `<name>_<lang>.xml`, so a language with no file (or a mistyped tag) was registered and
  the Visual Studio build failed later. Without the list the languages already came from
  disk; with it, a language that has no file is now refused, naming the ones that exist.
- **The name-based `find_references` fallback no longer counts a method's declaration as
  a call to it, and says what a table count leaves out.** In the declaring method's own
  body the first `name(` is `public void name(`, which was reported as a caller; it is
  skipped now (a recursive call still counts). A table target used to get a bare number,
  although its declarative references — form data sources, relations, entity mappings —
  are only in the cross-reference database; it now says so, as an EDT target already did.
- **`find_references` finds methods added by `[ExtensionOf]` classes.** The
  cross-reference database records such a method under the extension class only
  (`/Classes/<Ext>/Methods/<m>`); `Owner.method` queried `/Tables/<Owner>/Methods/<m>`,
  which does not exist, and reported 0 for a method with callers. It now also queries
  every class extension of the owner that declares the method, from the index's
  extension records. A bare method name (no owner) is resolved to the types that
  declare it and queried by their full paths, instead of reaching the bridge as a bare
  name that matches nothing and falling back to the name-based search; past 25
  declaring types it stays a bare-name lookup.
- **`find_references` includes declarative metadata references.** The bridge looked
  a target up only in its X++ shape (`/Tables/X`, `/Edts/X`), on the belief that
  targets are always plural with a leading slash. Metadata references are stored
  singular and without it, and for an EDT under its concrete subtype (`Table/X`,
  `Form/X`, `EdtString/X`, members `Table/X/TableFieldString/F`, `Table/X/Method/M`):
  on a live DYNAMICSXREFDB 2.3M of 19.5M references. A custom table's where-used
  returned 334 of its 785 references, missing every form data source and entity
  mapping; a custom EDT's, 12 of 108, missing every table field typed with it. Both
  shapes are queried now — including for `Owner.member` and explicit AOT paths, whose
  metadata twins are derived for methods of tables, classes, forms, views, data entities
  and maps, and for fields of tables, maps, views and data entities, each field under
  its exact type segment (a wildcard also matched a field group of the same name) —
  and metadata rows read as "object › member › property".
  The bridge returns exact totals split into code and metadata (references whose source
  no longer exists in the database are left out of both, as they are of the rows), and up to 500 rows per
  shape instead of 500 in all: sorted by source path, code rows used to fill the cap, so
  a large table (CustTable) showed no metadata reference at all. The list gives each
  shape its share of `limit`. A `targetType` that names a type now scopes a bare name to
  it (`CustTable` with `table` no longer counts the form, menu item and query named
  CustTable). The bridge's `--xref-database` help no longer claims a default it does
  not have.
- **The cross-reference database can be configured on a traditional VM.** The bridge got
  its DYNAMICSXREFDB server and name only from the XPP config, which exists only on UDE,
  so on a traditional VM it always started without cross-references and `find_references`
  quietly answered from its name-based search, missing every metadata reference. New
  settings `bridge.xrefDbName` / `D365FO_XREF_DB_NAME` (usually `DYNAMICSXREFDB`) and
  `bridge.xrefDbServer` / `D365FO_XREF_DB_SERVER` (defaults to localhost) take
  precedence over the XPP config, and `doctor` says when a traditional VM has none set.
- **`find_references` finds enum values, members an extension adds, entity members,
  table indexes, field groups and form data source methods.**
  An enum value is found as `Enum::Value` or `Enum.Value` (`/Enums/E/EnumValues/v`,
  `Enum/E/EnumValue/v`); there was no way to ask for one. A table field or enum value
  an extension adds is stored under the extension only (`/TableExtensions/T.Ext/Fields/f`,
  `/EnumExtensions/E.Ext/EnumValues/v`, and their metadata shapes), so `PurchLine.<added
  field>` returned 0; those are queried now. The index records a data entity as a view,
  so `Entity.field` was looked up under `/Views/` and matched nothing. New `targetType`
  values `data-entity`, `map` and `menu-item` scope a bare name like the other types do:
  an entity is not under `/Views/`, and a menu item often shares its name with the class
  or report it runs. `Table.Name` with `targetType` `index` or `field-group` finds a table
  index (`/Tables/T/TableIndexs/i`, `Table/T/TableIndex/i`) or field group
  (`/Tables/T/TableFieldGroups/g`, `Table/T/TableFieldGroup/g`); only when asked, because
  they often share a name with a field. `Form.DataSource.method` finds a form data source's
  method (`/Forms/F/DataSources/DS/Methods/m`, `Form/F/FormDataSourceRoot/DS/Method/m`).
- **A button added with `add-control` shows its caption** (#1047). The label was always
  written as `<Label>`, but buttons keep their caption in `<Text>` and groups in
  `<Caption>`. D365FO dropped the unknown element without an error, so the button
  rendered blank while the tool reported success. The caption element now follows the
  control type, in the order shipped forms use, on both the form-extension writer and
  the bridge. A data binding that the control type cannot carry (for example
  `dataField` on a Button) is no longer written; the reply says it was skipped.
  `controlType: "CommandButton"` and `"MenuFunctionButton"` in a form extension were
  written as String controls; they now produce the requested button.
- **`d365fo_file(action="project")` only touches projects under the configured solution
  roots.** Its `.rnrproj`/`.sln` writes and deletes were bounded only by "the folder looks
  like a projects folder", which every Visual Studio repo on the machine passes, and so
  does `%TEMP%`. One call could take a project out of another repo's solution and
  delete its files, or add a project there. `create`, `delete`, `add-object` and
  `remove-object` now refuse a path outside `D365FO_SOLUTIONS_PATH`, `workspacePath` or
  `solutionPath`. The error names these settings. The active project does not
  count as a root, because `create` activates what it makes and a project created in a
  foreign folder would otherwise vouch for the next call there. `delete` checks the
  projects folder rather than the project, since the shared `.sln` it rewrites sits one
  level above the project folder.
- **A table field's length is available without the bridge.** The full index
  build stored a field's bare base type as its signature and dropped the EDT the
  extracted metadata carried, so `DirPartyTable.Name` indexed as `String`
  rather than `DirPartyName`. `update_symbol_index` already stored the EDT, so
  the same column meant different things depending on which path last wrote the
  table. On a deployment with no bridge, `get_object_info(table)` therefore could
  not give a field's length at all, and an agent asked for it had to guess. The full
  build now stores the EDT (or enum type, or the base type when a field has
  neither), the same as the incremental path. The index-only table reader
  resolves each field's size through the EDT chain in `edt_metadata`:
  `Name: DirPartyName (String Size 160)`, and for a derived EDT that declares
  no size of its own, `(String Size 160, inherited from DirPartyName)`.
  The EDT is found whatever casing the field spells it in, and the output says
  the size leaves EDT extensions out — the index stores none, and an extension
  can change `StringSize`. Consumers that read the signature as an EDT —
  relation generation, table patterns, find-method parameter types, "fields
  typed as X" — now get one on a full index too. **Takes effect only after a
  full index rebuild.**
- **`search` ranking is unchanged by the above.** `search` full-text-matches
  the signature, and a table field is very often named after its EDT, so such a
  field would have matched the EDT's name twice and outscored everything that
  matches it once: on an ApplicationPlatform + Directory + Foundation index,
  `CustName` returned 20 fields called CustName out of 20 and lost every EDT and
  method. Table fields are now scored without their signature, which is exactly
  how they scored when it held a base type; view and data-entity fields, whose
  signature was never an EDT, keep theirs. Across 12 common EDT-name queries the
  top 20 is identical to the previous index's. The query still sorts by FTS5's own
  `rank` and re-scores the streamed rows, stopping as soon as no later row can enter
  the window: sorting on the score expression in SQL gave the same answer but made a
  broad query 2–3× slower on a full index (`Trans` 172 → 499 ms). Streamed, it costs
  0–45 ms (`Trans` 189 ms, `Name` 64 → 107 ms, warm cache).

### Dependencies
- **Major:** `vitest` and `@vitest/coverage-v8` 4.1.11 → 5.0.2 (dev only; no test or
  config change was needed, the coverage thresholds hold) and `dotenv` 17.4.2 → 18.0.4.
  dotenv 18 keeps the `config`/`parse` API the server uses; its log line moved from
  stdout to stderr, and the server passes `quiet: true` anyway, so the MCP stdio stream
  stays clean (checked with an `initialize` + `tools/list` round trip).
- Within the existing ranges: `@modelcontextprotocol/sdk` 1.30.0 → 1.31.0,
  `@azure/storage-blob` 12.33.0 → 12.34.0, `@types/node` 26.6.1 → 26.6.3, `tsx`
  4.23.13 → 4.23.15, plus transitive updates. Supersedes Dependabot #1058–#1063.

## [1.18.0] — 2026-09-24

### Added
- **Extension classes can follow their own naming style.** `EXTENSION_NAMING_STYLE`
  drove two independent decisions — the token of an element extension
  (`CustTable.ContosoRobotics`) and that of a CoC class
  (`CustTable_ContosoRobotics_Extension`) — so a convention spelling them
  differently had to pick one and have the other rewritten on every `create`.
  New setting `naming.extensionClassStyle` / `EXTENSION_CLASS_NAMING_STYLE`
  (`inherit` | `prefix` | `model-name`) applies to extension classes only; the
  default `inherit` keeps today's behaviour. `applyObjectPrefix`,
  `normalizeObjectName`, the naming check, `validate_object_naming` and
  `get_workspace_info` each ask the style that belongs to the name in hand.
- **Method bodies are served from the symbol index when the bridge and the
  metadata files are both unreachable.** A read-only deployment has neither a
  C# bridge (.NET Framework) nor a PackagesLocalDirectory, which were the only
  two sources the body readers consulted, so every request for X++ source there
  answered "not found" or "signatures only" — for bodies the server had already
  indexed. `symbols.source` is populated at index time for every method-owning
  type: measured on a production index, 639,397 method rows, 100% with a
  non-empty body, averaging 763 characters against the 331-character
  `source_snippet` preview. `get_object_info` (both `options:{method,
  include:"source"}` and the `compact:false` listing) and `find_references` now
  fall back to it, always LAST, and label the output as coming from a snapshot
  that can lag the live model. No schema change, no re-index. What it does not
  change: `symbols_fts` still indexes `source_snippet`, so which methods
  `find_references` can FIND is the same — a caller that never mentions the name
  in its first ten lines stays invisible.
- The fallback is skipped when the object's own metadata file WAS read and does
  not declare the method. That is a live fact about the model, and the index is
  a snapshot that can still hold a method renamed or deleted since — serving it
  would beat a correct "not found" with a stale body, under a line claiming the
  metadata files were unavailable when one had just been parsed.
- **A model descriptor's `<ModuleReferences>` can be edited through the tool**
  (#1030, #1031). New `objectType="model-descriptor"` on
  `d365fo_file(action="modify")` with `add-module-reference` /
  `remove-module-reference` (parameter `moduleReference`) — the last file under
  `Metadata/` with no write path, so adding a reference before writing code that
  names another model's type no longer means hand-editing XML. XML-only; nothing
  is created implicitly (a missing descriptor or `<ModuleReferences>` element is
  reported, not invented); a duplicate is refused case-insensitively; the module
  is probed as a package folder and a miss warns rather than refuses; the entry
  lands in sorted position when the file is sorted, indentation and BOM are kept,
  and an `i:nil="true"` element is materialised the way Visual Studio does it. A
  standard Microsoft model's descriptor is refused, and only
  `objectType="model-descriptor"` may target a descriptor path at all.
  `get_workspace_info(diagnostics=true)` lists the current references, and a
  write refreshes the model's visibility cache so `resolve_references` sees it
  without a restart. Before release, an audit found that the FIRST reference
  added to a descriptor with none was followed by the write's preservation guard
  "restoring" duplicate `Publisher`/`SolutionId`/`Version*` elements out of
  order — its XML scan did not recognise the end tag `</d2p1:string>`.
  Namespace-prefixed element names are now part of that grammar.

### Changed
- **The model-visibility oracle is stricter** (#1030). The descriptor parser
  scanned the whole document for `<d2p1:string>`, so `<InternalsVisibleTo>` and
  `<AppliedUpdates>` entries counted as module references: 112 of 176 real
  descriptors over-reported, 606 phantom references in all. Both the build-queue
  ordering of `build_d365fo_project` and the visibility check behind
  `resolve_references` read that list, and every phantom made the check more
  permissive. Only `<ModuleReferences>` is read now — so "type not visible"
  findings that were silently waved through can appear, and under
  `GROUNDING_ENFORCE=true` they can block a write.

### Fixed
- **`generate_object` names an extension class what `create` will write** (#1041).
  The pattern generator assembled `{Base}{Infix}…_Extension` by hand, while
  `d365fo_file(action="create")` normalises every `_Extension` name with the token
  right before `_Extension` — so `SalesTableCRForm_Extension` and
  `SalesTable_SalesLineCRDS_Extension` were written as `…CRFormCR_Extension` and
  `…CRDSCR_Extension` even in the default style, and a model-name class style was
  ignored outright. The generator now asks the writer's own `normalizeObjectName`,
  in every style including `EXTENSION_CLASS_NAMING_STYLE`. The form-handler,
  form-datasource and form-control skeletons therefore carry the token after
  `Form`/`DS`/`Ctrl` (`SalesTable_SalesLineDSCR_Extension`), the placement shipped
  code uses: of 217 form data-source extension classes, 12 put it after `DS` and
  none before.
- **A misspelled naming style is flagged instead of silently meaning the default.**
  `EXTENSION_NAMING_STYLE=modelname` behaved as `prefix`, and an unknown
  `EXTENSION_CLASS_NAMING_STYLE` as `inherit`, with nothing said. `get_workspace_info`
  now names the variable, its value and what it is treated as.
- **A write the bridge declined is no longer reported as a write that happened.**
  The bridge answers a skipped operation with `{ success: true, skipped: true, reason }`
  — nothing failed, nothing changed. `BridgeWriteResult` never declared `skipped`, so
  not one wrapper read it: all four skippable operations (`add-field` on a
  data-entity-extension, `add-field-to-field-group`, `add-menu-item-to-menu`,
  `add-data-source`) fell through to their success branch and rendered
  "✅ … added" over a file the provider never opened, discarding the bridge's own
  explanation on the way past. A batch of three such operations replied
  "✅ 3/3 operation(s) applied" and "✅ Verified: on disk" over a byte-identical
  file whose mtime had not moved; the caller then built and checked in against
  metadata that did not exist. `skipped` and `reason` are now on the result type,
  rendered by `skippedMessage()` as "⏭️ NOT written — …" with the reason, counted
  separately in the batch header ("2/3 applied, 1 skipped"), and kept out of the
  set of files the per-file "Verified: on disk" and symbol-index trailers sign off
  on — in a batch and on a single operation alike. The symbol index was never at risk: it re-parses from disk, so it recorded
  the unchanged file correctly throughout.
- **`add-data-source` no longer drops a data source because its table is already
  bound.** The idempotency guard skipped on a *table* match as well as a name
  match, on the stated theory that "adding a second binding to the same table is
  almost always an accident". A form routinely joins one table into several
  branches of its query — Microsoft's own `PurchLineBackOrder` carries `PurchTable`
  and `PurchTable1`, both over `PurchTable` — so the rule silently discarded
  legitimate metadata — and not only through joins: a census of the 8,310 shipped
  forms with data sources found 313 that bind one table in two or more *unjoined*
  root data sources (`DocuHistoryForm`: `DocuHistoryHeaderDS` and
  `DocuHistoryGridDS`, both over `DocuHistory`), so no join-based narrowing of the
  rule would have been safe either. Both the `form` and `form-extension` branches
  now skip on a name collision only. A data source whose table is already bound
  is written and the reply names the existing bindings, so an accidental
  duplicate of a template stub is visible without being refused. **Requires a rebuilt bridge binary**; the reporting fix
  above is TypeScript and takes effect without one.
- **The naming check no longer warns about the canonical extension-class name.**
  `CustTableBku_Extension` is exactly what the prefix style produces and what the
  write path returns untouched, yet the check answered "Extension name does not
  include model's extension infix Bku" and recommended `CustTableBkuBku_Extension`.
  When `baseObjectName` is not supplied it is derived as everything before
  `_Extension` — `CustTableBku` — which leaves an empty middle for the infix test to
  look at. `prepare(mode="create")` never sends `baseObjectName` and the validator's
  parameter is optional, so the warning landed on every correctly named extension
  class asked about through either door. The derived base now gives the token back:
  it also fixes the reported `Base Object:` (`CustTable`, not `CustTableBku`) and the
  suggestions built from it, which had offered `CustTableBku.BkuExtension`.
- **The check now says when the write path will use a different name.** An assembled
  name such as `CustTable_Bku_Table_Extension` satisfies every rule and then lands on
  disk as `CustTable_Bku_TableBku_Extension`, because the trailing `_Extension` makes
  the whole string read as a base class and the infix is applied a second time; the
  caller went looking for the file under the name it asked for. `class-extension`
  names are now compared against what `d365fo_file(action="create")` would write, and
  a difference is reported with both names. Only when the token both paths use is the
  same one — an explicitly passed `modelPrefix` is not what the writer reads — and not
  on a name already rejected.
- **Converting a model-name-styled class name to the prefix style left a stray
  separator.** `CustTable_ContosoRobotics_Extension` under `EXTENSION_NAMING_STYLE=prefix`
  became `CustTable_Ctso_Extension`: the model token was stripped but the underscore it
  sat behind was kept, so the infix landed one character late. It is now
  `CustTableCtso_Extension`, the spelling every name of this shape in
  PackagesLocalDirectory uses.
- **A full build shipped runtime metadata for code that no longer existed**
  (#1026). xppc's metadata write-back does not reliably refresh an existing
  `XppMetadata` tree: a class whose field was removed compiled to IL without it,
  while its `XppMetadata` — and so the binary `.md` manifest serialized from it —
  still declared it, under a green build. `build_d365fo_project(fullBuild: true)`
  now clears the model's compiler-metadata tree before compiling, so the
  write-back is unconditional; a failed delete warns (the `.md` may then not
  match the code) rather than failing the build. The incremental counterpart is
  the next entry.
- **An incremental build still shipped runtime metadata for code that no longer
  existed.** xppc's metadata write-back rewrites an element's
  `XppMetadata` file when the element gains something, but never when it loses
  something: a removed field or a deleted class stays declared there, and the
  binary `.md` manifests are serialized from that tree — under a green build.
  #1026 fixed this for `fullBuild: true` by clearing the whole tree; an
  incremental build (the default) cannot do that, because xppc then writes back
  only what it recompiles and every unchanged element would disappear. Before
  every incremental compile, `build_d365fo_project` now deletes only the
  metadata files whose source is newer (and touches that source, so xppc is
  sure to recompile it even if an earlier build already did) or whose source is
  gone. A model folder with no source at all is left alone. Verified against
  xppc on a UDE box: removed fields and deleted classes disappear from the
  metadata and the `.md`, unchanged elements are untouched, and the scan takes
  ~0.3 s for a 4,400-element package.
- **Writing a descriptor no longer invents a class or a missing project entry**
  (#1030). A file in no `Ax*` folder was classified as a class by the symbol
  indexer — every descriptor write added a phantom CLASS named after the model,
  which `search` returned as an exact match — and the inline write verification
  reported a missing `.rnrproj` entry for an invented `AxClass\<Model>`. Such
  files are no longer indexed (a re-index cleans up earlier phantoms), and the
  membership check is skipped for any type with no `Ax*` folder.

### Dependencies
- Routine lockfile refresh within the existing semver ranges: `@clack/prompts`
  1.8.0 → 1.8.1, `@biomejs/biome` 2.5.12 → 2.5.14, `@types/node` 26.5.1 →
  26.6.1, `zod` 4.6.1 → 4.6.5, `hono` 4.13.7 → 4.13.8, plus transitive updates
  (`package-lock.json` only). `@clack/prompts` 1.8.1 now types a cancelled
  prompt as `typeof CANCEL_SYMBOL` instead of `symbol`, which broke the
  type-check of every CLI prompt; the CLI's `ensure()` helper now strips any
  symbol from the result type. No runtime change.

## [1.17.4] — 2026-09-10

### Dependencies
- Routine bump of direct dependencies within their existing semver ranges:
  `@clack/prompts` 1.7.0 → 1.8.0, `@types/node` 26.4.1 → 26.5.1, `zod` 4.5.4 →
  4.6.1, plus the transitive updates `npm install` pulled in alongside them
  (`package-lock.json` only — no `package.json` range changed).

### Fixed
- **`doctor` kept its own copy of the query that hung the server, and the copy
  was the unfixed one.** 1.17.3 put the unary `+` on the prefix sample's
  `parent_name IS NULL` so the planner seeks `idx_symbols_model`; `doctor` read
  the same evidence through a duplicate of the query that never got the fix, so
  the command a user runs *because* the server looks stuck took the same eight
  minutes — and, missing the two-band split as well, inferred the prefix from a
  different sample than the server it was diagnosing. Measured on a production
  database (1,188,748 rows, 2.5 GB) with a cold file cache: **483 s** on the
  plain plan, 632 ms warm, 17 ms on the model plan. Both now call one
  `readModelObjectNames`, and a test EXPLAINs the SQL that function actually
  issues rather than a copy written in the test, which is what let the two drift
  apart in the first place. A sweep of the other nine `parent_name IS NULL`
  queries found no third instance: every one of them carries a selective
  equality (`name`, `type`, `file_path`) that outranks the parent_name index.
- **The drive scan no longer blocks the event loop.** C:, K:, J: and I: are
  probed unconditionally — deliberately, since skipping one hides the packages
  root on it — but `statSync` on a disconnected mapped network drive freezes the
  thread it runs on for the SMB timeout, and on the main thread that is every
  request, every log line and every heartbeat. The scan now runs on
  `fs.promises` (`warmPackagesRoots`), started at server startup in both
  transports and awaited by `ConfigManager.ensureLoaded()`, which every request
  passes through before it reaches a synchronous getter. Same letters, same
  budget, same ranking — the stall just lands on the libuv threadpool instead.
  Probes stay sequential on purpose: the pool has four threads, and several dead
  drives probed at once would occupy all of them. The synchronous scan remains
  as the fallback for the CLI and for anything that beats the warm-up.

### Changed
- **`idx_symbols_parent_name` is dropped, and the prefix sample gets a covering
  index.** Two schema changes that between them retire the defect above rather
  than patch it again.

  The bare index on `parent_name` earned no query and cost several. Verified on
  the production database before removing it: every legitimate member lookup —
  `parent_name = ?`, `parent_name = ? AND type = ?`, `type = ? AND parent_name = ?`
  — already planned on `idx_parent_type_name` (covering) or `idx_type_parent`.
  The one shape that chose the bare index was `parent_name IS NULL`, which is
  the shape it must never serve. 1.17.3 defused the known instance with a unary
  `+`; dropping the index means no future query can be captured by it, whether
  or not whoever writes it knows to add the guard. The `+` guards stay: they
  cost nothing, they document the hazard, and they still hold on a database
  built before this.

  `idx_model_type_name ON symbols(model, type, name, parent_name)` covers the
  sample outright. Without it the plan seeks `idx_symbols_model` and then reads
  the table row by row, and since the query is `ORDER BY type, name LIMIT n` it
  had to pass over EVERY row of the model before the limit could apply — so a
  large model cost 9.2 s cold and 2.4 s warm even on the *right* index. Ordered
  (model, type, name) the seek walks in the order asked for and stops at the
  limit, and with `parent_name` carried as a fourth column nothing touches the
  table at all.

  Measured end to end on a copy of the production database (2,386 MB,
  1,188,748 rows): the prefix read for a large model goes **1,143 ms → 0.2 ms**,
  and the plan loses its `USE TEMP B-TREE FOR ORDER BY`. `ANALYZE` is
  deliberately not run afterwards — verified with zero `sqlite_stat1` rows for
  the new index, the planner still chooses it, because a covering index that
  also satisfies the ORDER BY wins structurally rather than statistically.

  Migration costs, also measured on that copy: the `DROP` is **139 ms** and
  frees its pages without reading the table, so it runs inline at open. The
  `CREATE` is **53 s**, which is precisely why it does not: it joins the
  existing deferred-index mechanism (`ensureFilePathIndexes` → renamed
  `ensureDeferredIndexes`), inline on a small or empty database and on a worker
  thread on a large existing one. Building it on the main thread would have
  recreated the very startup freeze this release removes. Net file size
  2,386 → 2,402 MB: the dropped index frees most of what the new one takes.
- **"Still loading" says what it is loading.** A first start with an empty
  database indexes the whole packages directory before `dbReady` resolves —
  tens of minutes on a real install — and every symbol-backed tool in that
  window got a sentence that was byte-identical on the first retry and the
  twentieth, so nothing distinguished a build that was progressing from a server
  that had died. `indexMetadataDirectory` now reports its phase, the startup
  worker forwards it, and the wait answers with the model being read and its
  position in the build order ("model 3 of 32, 6 min in"). Deliberately no
  percentage: models are indexed largest-first and differ by two orders of
  magnitude in size, so a percentage drawn from the count would be a confident
  lie — the honest signal is that the count keeps moving.

---

## [1.17.3] — 2026-09-07

### Fixed
- **The first `get_workspace_info` of a session took 337 s and printed
  nothing.** Measured live on 2026-09-07, and 356 s / 424 s on two earlier cold
  starts; the same call warm is 0.2 s. Three independent causes, all fixed:
  - The prefix inference behind the `Prefix :` line seeked on the wrong index.
    `parent_name IS NULL` reads like an equality and `ANALYZE` prices it as one
    (~13 rows per value), but NULL is every top-level object of every model —
    180,664 of 1,188,748 rows on a production index, against 274 for the model
    being asked about. The term now carries the unary `+` that strips its index
    affinity, so the seek is on `idx_symbols_model`: 454 ms to 1 ms warm, and
    cold the difference between minutes of random reads over a 2.5 GB file and
    none. The sample of regular objects is also capped at 60 (extensions stay
    first and uncapped): inference needs four of them and decides on 60 %
    coverage, so reading 400 answered a question 60 settle.
  - `get_workspace_info` skipped the `dbReady` wait, and with it the 55 s
    ceiling every other tool has. The exemption rode on `LOCAL_TOOLS`, which
    answers a question about *locality* — can this run away from the `K:` drive
    — and was read as "needs no index"; this tool reads the index twice. It now
    waits, and says "still loading, retry" instead of hanging. So does
    `update_symbol_index`, which writes THROUGH the context's symbol index and
    before the swap was reindexing the in-memory stub and reporting success.
  - Nothing could be printed while it worked. In stdio mode `console.log` is
    filtered down to error-bearing lines, and the `LOG_FILE` mirror sits on
    stderr, so every startup progress line was dropped from both — a five-minute
    hang left a log holding a start banner and nothing else. Those lines are now
    kept in `LOG_FILE`, timestamped, while the client's pane stays clean, and an
    in-flight tool call re-announces itself every 15 s so a slow call is
    distinguishable from a stuck one (and, for clients that honour progress
    notifications, its request timeout is reset).
- **`get_object_info(include="xml")` could not read another model's object.**
  It resolved the file through the configured model's folder layout and nothing
  else, so a Microsoft class — or any other custom model's — came back as "no
  file on disk, pass `options.modelName`", a whole round trip for a fact the
  same tool prints in every other include mode (`**Model:** Foundation`). The
  lookup now falls back to the symbol index, which knows every model, resolves
  the rows that store a path relative to a packages root, and checks each
  candidate on disk so a stale index row stays a clean "not found". The message
  names the models that DO hold the object: told only to pass `modelName`, an
  agent guessed `"Application Foundation"` before `"Foundation"` — three calls
  for one file.
- **"Call again for the verdict" could never be carried out.** Both background
  scans behind `get_workspace_info` (index freshness, recently edited objects)
  cached their result for 30 s and then fell back to "still running", so an
  agent re-asking any later than that got the identical line — observed as three
  calls 105 s apart with byte-identical output. `pending` is now said only until
  the first scan completes; after that the last result is served and the refresh
  runs behind the answer. A `fresh` verdict drawn from an aged scan says how old
  it is; `stale` does not need the caveat, since files only ever get newer.

---

## [1.17.2] — 2026-09-04

### Changed
- **Workspace detection prints only conflicts.** The four-line
  `Auto-detection successful` block (ProjectPath / ModelName / SolutionPath /
  Source) went to stderr on every start, and VS Code shows every stderr line as
  `[warning]` - four warnings per session on every machine, working or not,
  which made a healthy resolution look like a fault. The routine outcome (and
  the cache-hit, root-match, git-branch and BFS-fallback lines around it) now
  goes to the debug log (`DEBUG_LOGGING=true`); `get_workspace_info` and
  `d365fo-mcp doctor` still report the resolution with its source. What IS
  printed, once per distinct case, is the one state that was never reported
  before: the model named in `D365FO_MODEL_NAME` / `.mcp.json` disagreeing
  with the `<Model>` of the project the workspace scan picked - the state in
  which writes target one model while new files are registered into a project
  of another. Silent when a `projectPath` is configured too, because the
  detected project is unused then. The per-call `Using explicit packagePath`
  line, printed on most tool requests, moves to the debug log as well.
- **The AosService drive scan is bounded.** It probed C: to Z: with one
  synchronous stat per letter, lazily on the first tool call that needed a
  packages path - and a stat on a disconnected mapped network drive stalls for
  the SMB timeout, which is how `get_workspace_info` could hang for tens of
  seconds and then be instant for the rest of the session. C:, K:, J: and I:
  are now probed first and always, the other letters only inside a 2 s budget;
  `D365FO_SCAN_DRIVES` (e.g. `C,K`) pins the probed set. `doctor` and the
  not-found messages name the letters that were skipped and any probe that
  took over a second, so a missed volume is reported rather than silent.
- **The .rnrproj walk skips profile and system folders.** The workspace it
  starts from is whatever the client reported - `process.cwd()` when VS Code
  gives nothing better - and that has been `C:\Users\<user>` itself, where
  five levels of `AppData` is hundreds of thousands of entries walked to find
  nothing. `AppData`, `$Recycle.Bin`, `Windows`, `Program Files`, `ProgramData`
  and the package caches are skipped now, case-insensitively.
- **First-start metadata indexing runs on a worker thread.** With an empty
  symbol database and `METADATA_PATH` set, the server indexes before it
  declares itself ready - synchronously, end to end, and inline on the main
  thread, so every tool call (`get_workspace_info` included) hung for the whole
  build on exactly the machine where the server was being tried for the first
  time. The same build now runs in `startupIndexWorker` on its own WAL
  connection; `dbReady` is still held until it completes, so symbol-backed
  tools keep answering "still loading" instead of returning empty results, but
  the event loop is free and the tools that need no symbols answer at once.
  The worker's console output is routed to stderr (stdout is the protocol
  channel in stdio mode), and a failed build is reported by name rather than
  as "metadata path not accessible".

---

## [1.17.1] — 2026-09-04

### Fixed
- **`install.ps1` failed on every machine without a `K:` drive** (#1010). The
  installer probes `K:\d365fo-mcp-server` for a pre-npm checkout, and Windows
  PowerShell 5.1's `Join-Path` validates the drive and throws
  `DriveNotFoundException` before the npm install ever starts - which is the
  case on a stock D365FO VHD. The `.git` probe now composes the path without
  drive validation; a candidate on a missing drive is simply skipped.

---

## [1.17.0] — 2026-09-03

### Removed
- `docs/XPP_LANGUAGE_COVERAGE_PLAN.md` (the **v4** plan) is **deleted**, under the
  lifecycle rule it carried itself: all phases H0-H6 shipped, core coverage 74/74,
  total 124/124, 0 `golden_pending`, and the full-install validator sweep clean at
  105,686 files with zero error-severity findings.

  The durable record is where it belongs and not in a plan file: the census
  figures are inside the knowledge rules that use them, the rejected options are
  in the source that implements the alternative (`reportDesignXml.ts` explains why
  there is no `add-column` and no provenance fingerprint; the TST rule comments
  explain why they are not what the plan specified), the evidence is in the
  goldens and the two committed SysTest documents of `L2-tdd-red-green-cycle`, and
  the reasoning per phase is in PRs #999-#1006.

  Its non-goals, its measurement-rejected rules, the six eval cases deliberately
  not authored and the one noted-but-unfixed defect moved to `docs/BACKLOG.md`
  rather than disappearing with it. This is the second plan file to go the same
  way; the v3 one was deleted 2026-09-01.

### Added
- **`report-design` — the first write path an AxReport has ever had.**
  `d365fo_file(action="modify", objectType="report", operation="report-design")`
  with `reportAction="refresh-dataset"` (copy the temp table's fields onto the
  report's dataset — the information is on disk, nothing about it is a design
  decision) or `reportAction="add-parameter"` (declare a parameter AND bind it
  to the dataset in one write, because the two elements must agree). New
  parameters: `reportAction`, `tableName`, `datasetName`, `parameterName`,
  `parameterDataType`, `parameterHidden`, `promptString`. Layout stays with the
  Report Designer: there is deliberately no `add-column`, because an RDL error
  surfaces only in the SSRS renderer where no build and no test can see it. The
  operation is metadata-only and additive-only, and that guarantee is a property
  of the operation, not of the file's provenance — a fingerprint that refused
  "foreign" designs was rejected for having the wrong shape.

  It paid for its schema bytes with a measured trim: tool annotations that only
  repeat the MCP spec default (`readOnlyHint: false` on 6 tools,
  `idempotentHint: false` on 4) are no longer sent. `destructiveHint: true` is
  also a default and is kept on purpose: a client that reads absence as
  "unknown" becomes MORE cautious about a missing `readOnlyHint` and LESS
  cautious about a missing `destructiveHint`, and only the first direction is
  safe. ListTools headroom 49 → 251 chars. (PR #1001)

- **`add-field` can write a container field.** `fieldBaseType="Container"` was
  refused as a parameter that changes nothing and `fieldType="Container"` as a
  missing EDT; the C# bridge had handled it since it was written and only the
  TypeScript side never routed to it. A census settled the type question on the
  way: 280 of 332 shipped container fields DO carry an EDT (`Bitmap` is what a
  shipped report temp table uses for a company logo), and typing the field with
  it silences `BPErrorTableFieldNotDefinedUsingType`. (PR #1002)

- **Reports, the runtime half.** `get_knowledge` topics for the report runtime
  API (contracts, print destinations, pre-processing) and for the RDL people
  actually write, from a census over the 961 shipped designs: `IIf` 29,703 uses
  across 775 reports; `Avg` and `Lookup` zero — an aggregation belongs in the
  data provider, where it can be tested. `generate_object(pattern="systest")`
  gains `testTargetType="report-dp"`, and four eval cases were captured from
  clean builds, one of them (`L4-tdd-report-dp`) with a red-then-green run under
  `SysTestConsole.exe`. That red run corrected the case's own premise:
  `assertNotNull(dp.getTmp())` takes `Object`, an empty buffer boxes to null,
  and the assertion tests whether the last select found a row. (PR #1002)

- **SysTest attributes and ATL, both re-derived from usage.** The scaffold takes
  `attributes: string[]` and `arrange: "buffer" | "atl"`; `prepare(mode="test")`
  names the ATL packages a model is missing and what each costs. The catalogue is
  a census of the 884 shipped test classes, and it inverted the plan: the two
  most-used attributes (`[SysTestCheckInTest]` 1,875 uses, `[SysTestGranularity]`
  165) were missing from it, most of what it listed has zero shipped uses, and
  `SysTestSuiteCompanyIsolateClass` — named as THE isolation mechanism — has been
  `[SysObsolete]` since 2014. The ATL tree is read from the AOT
  (`src/knowledge/atlNodes.generated.ts`, 1,105 data classes, 351
  record-producing nodes); 107 of them hand back an `AtlEntity` wrapper that
  needs `.record()`, which the oracle's own header example had omitted. (PR #1003)

- **Six knowledge catalogues written from censuses, and every one got SMALLER.**
  `form-runtime-api` (of `FormRun`'s 209 methods, 49 are ever called through
  `element.` across 9,442 shipped forms; `args()` alone is 92% of platform calls;
  `UpdateDesignMode` appears in zero files), `data-entity-methods` (ranked over
  5,805 entities; `mapEntityToDataSource` outnumbers its "pair" 11 to 1), CoC
  target kinds (`queryStr` has zero shipped uses; `mapStr` and `viewStr`, which
  the plan omitted, both ship), `IncludedColumns` (zero in 18,377 tables),
  relation types and index properties. The censuses H2 and H3 had shipped were
  re-measured first: a hand-rolled `<root>/<pkg>/<pkg>/<AxType>` walk silently
  skipped the 12 model folders not named after their package, ApplicationSuite/
  Foundation among them. `npm run oracle:usage` and `npm run oracle:atl` now walk
  models the way the server does. (PR #1004)

- **H5 breadth: twelve gaps, three validator rules, one refuted claim.** Topics
  `email-sending`, `file-io-write`, `http-json-xml`, `xrecord-buffer-api` and
  eight extended ones. `validate_code` gains **TST001** (`assertExpectedException`
  does not exist; 0 of 66,754 shipped classes), **TST002** (`[SysTestMethod]` in
  a class that extends NOTHING — not "does not extend SysTestCase", because 31 of
  the 56 shipped classes reach it through a chain and the literal rule would fire
  on more shipped classes than it caught) and **TST003** (a test method with no
  `assert*(`, warning; triggered by the attribute, since only 2.4% of shipped
  test methods are named `test*`). Whole-install sweep: 105,686 files, zero
  error-severity findings. An R-only case measured that an `anytype` CAN be
  re-typed at run time, contrary to the folklore. `get_knowledge` topic
  `tdd-workflow` — asked for by the plan, logged as shipped, never written until
  the taxonomy's dangling-id check caught it. (PRs #1005, #1006)

- **`L2-tdd-red-green-cycle` commits the RED run beside the green one**, from one
  uninterrupted cycle on the VM: the assertion failed for the stated reason, then
  passed with only the implementation changed. Every other case commits a green
  document, and a green document alone cannot tell a working test from an empty
  one. (PR #1006)

- **The red-first loop, made findable.** It was complete and unused: across 1,603
  real MCP calls in 47 sessions, `prepare(mode="test")` was called 0 times and
  `run_systest_class` 0 times, while `prepare(mode="change")` ran 54 and
  `d365fo_file(modify)` 195 — and roughly thirty-five of about fifty genuine
  knowledge questions were the table `validateWrite` Chain of Command contract,
  the exact rule the loop was built to test. A feature nobody finds is
  indistinguishable from one that does not exist.

  `prepare(mode="change")` now carries a `### Test first?` section and a write
  that lands X++ on an untested object gets one `> **Untested.**` line. Both cost
  zero ListTools bytes — they are response text, not schema.

  The trigger is BEHAVIOUR, never structure. A testable object family is
  necessary and not sufficient: the deciding signal is the operation, so
  `add-method` and `replace-code` fire and `add-field` on the same table
  extension does not. Adding a field is metadata, its oracle is the golden diff,
  and a SysTest asserting it would only check that the compiler did its job.

- **Three more SysTest shapes** (`testTargetType`: `coc`, `event-handler`,
  `service`, beside `class` and `table`), because they observe the behaviour in
  three different places and the wrong one produces a test that compiles, runs,
  passes and proves nothing:
  - `coc` exercises the BASE class and never names the wrapper — Chain of Command
    is transparent at the call site, so a test that references the `_Extension`
    class passes with `next` never reached. Two inputs, because a wrapper that
    ignores `next` and returns a constant passes a single assertion.
  - `event-handler` performs the write and reads back what the handler changed; a
    handler fires out of band and cannot return a value.
  - `service` calls a SysOperation service directly with a hand-built contract —
    no controller, no dialog, no batch queue.

  All three are promoted from SysTests that actually EXECUTED on the VM
  (2026-08-31, 2/2 each) and were then compiled by
  `scripts/oracles/probes/coverage-v4.ts` — green without a TestEssentials
  reference, which is what the scaffold's own warning promises.

  `prepare(mode="test")` picks the shape and prints the call that selects it, so
  the two halves of the loop cannot disagree. It reduces an extension name to its
  base first, index-verified: the infix between base and `_Extension` is a
  per-model convention, so stripping the suffix alone leaves a name that is not
  an object.

- **ATTR003 — two attributes stacked on a method.** X++ takes several attributes
  on a method only inside one bracket, comma-separated. Two bracketed lines is a
  parse error, and the compiler answers `Invalid token '['` with a column number
  and abandons the whole file — it names a token, not a rule. That is the precise
  opposite of the case that got DECL001 and CONV001 rejected, where the
  compiler's own message was exact and local.

  The exemption is the hard half and it was measured, not reasoned: a census
  found 2,163 shipped AxClass files stacking attributes on a CLASS declaration
  and **0 of 760,583 shipped methods** doing it. Our own knowledge base invites
  the mistake by listing `[SysTestMethod]`, `[SysTestCategory]` and
  `[SysTestPriority]` one under another; both entries now say it is a menu, not a
  stack.

- **The measurement harness the coverage work runs on is in the repo**, after two
  rounds of losing it to a session scratchpad: `npm run oracle:terms` (1,165
  language constructs matched against what the server teaches, checks, writes and
  proves — no D365FO install needed), `npm run oracle:demand` (what callers
  actually ask for, redacted to values the server itself defines because the logs
  hold customer object names), `scripts/capture-golden.ts` (the eval step that had
  no script, with four gates and tests), and `eval/api-members.snapshot.json` over
  a committed list of the API surface.

### Fixed
- **`report-design(add-parameter)` wrote `DataType` where the deserializer drops
  it.** The writer emitted `Nullable, PromptString, DataType`; a census of all
  13,911 parameters in the 1,063 shipped reports puts `DataType` between
  `AllowBlank` and `Nullable` with zero contradicting instances (before
  `PromptString` 3,104:0, before `Nullable` 2,139:0). An element met out of
  sequence is dropped without a word and the build stays green, so a
  `System.DateTime` parameter reached the dialog as a `String` — in the committed
  golden of `L4-ssrs-report-parameters`, too, which was corrected by hand and
  says so in its README. The order is now the shipped one, the tests pin it
  against what the scaffold itself emits, and the `axreport-anatomy` topic
  carries the census and no longer claims the operation does not exist.

- **`add-parameter` wrote half a parameter and called it success.** The
  declaration was written BEFORE the dataset was resolved; when no dataset could
  be found (several datasets and no `datasetName`, a wrong name, a self-closing
  `<Parameters />`) the reply was ✅ "bound it to dataset '(none — no dataset
  resolved)'", and the retry with the right name hit the "already declared"
  guard, so the parameter could never be bound at all — the exact half-write the
  operation exists to prevent. Both insertion sites are now resolved before the
  first byte is written, an unresolved dataset is an error that writes nothing,
  and a parameter left declared-but-unbound by the old version is bound on the
  next call rather than refused. Also: `promptString` is XML-escaped,
  `parameterDataType` must look like a .NET type name, inserted elements take
  the closing tag's line instead of doubling its indentation, and
  `refresh-dataset` drops the memoised table listing before looking the temp
  table up, so one created a moment ago is no longer "not found on disk".

- **ATTR003 fired on a legal class-level attribute stack** whenever a comment
  sat between the attributes and `class`. `maskStringsAndComments` keeps the
  comment opener and blanks the rest, so a `///` line comes back as `//` and
  spaces: the `startsWith('///')` skip never matched, `//` and `/* */` lines were
  not skipped at all, and the comment became the "declaration". Shipped code
  puts its doc comment above the attributes, which is why the 105,686-file sweep
  was clean. TST003 had the same skip and silently did NOT check a test method
  behind a comment; both share one masked-line helper now.

- **TST002 reported `extends nothing` when the `extends` clause sat on the next
  line.** The header regex stopped at the newline; it now runs to the opening
  brace.

- **`testTargetType` was invisible.** It shipped in 1.16.0 as the selector for the
  table test shape and was absent from the `pattern` mode's op-spec `optional`
  list — and since these parameters are deliberately kept off the wire schema, the
  op-spec is the only place they are documented. The mirror image of the failure
  this repo has twice paid for, where an error demanded a parameter the caller had
  no way to send.
- **`docs/ARCHITECTURE.md` claimed 40 validator rules** and listed their ids, for
  months after the count was 50 — it had missed two entire coverage waves
  (COC006, BP005, DOC001, OP001, SET001, RPT101/102, XML008-010). A stale roster
  is worse than none: it is what a reader consults to decide whether a check
  already exists, so the answer it gives sends them to write a duplicate.
  `tests/tools/validatorRuleInventory.test.ts` now derives both sides.
- **Seven coverage-taxonomy notes claimed a case did not exist** when it had been
  captured on 2026-08-31, so `eval/COVERAGE.md` rendered a green row beside a
  sentence saying the proof was missing. The existing gate only knew the word
  "pending"; these said "No case yet", "no captured case yet", "is the one to
  author". The gate now matches future-tense phrasings, and was verified against
  the pre-fix taxonomy.
- **Two testing topics that both explained SysTestCase** and disagreed about the
  naming convention. The base is read one topic at a time, so a contradiction
  between two of them is invisible to the reader. `unit-testing` is now
  authoritative and absorbed the two facts only `testing` had — that
  `[SysTestTarget]`'s second argument is the element TYPE, and the ATL entry
  point; `testing` keeps the one question it uniquely owns, which kind of test to
  write at all.

### Changed
- Dependencies: `@biomejs/biome` 2.5.11 → 2.5.12, `@types/node` 26.4.0 → 26.4.1,
  `tsx` 4.23.12 → 4.23.13 (30 lockfile entries, no major). `npm update` on
  Windows had dropped the two Linux `@biomejs` optional-dependency entries from
  the lockfile, which broke `npm ci` on the Linux CI runners; they are restored.
  (PR #1007)

---

## [1.16.2] — 2026-09-01

### Fixed
- **The installed server would not start: `ERR_MODULE_NOT_FOUND` on
  `dist/eval/oracle/systest.js`.** `run_systest_class` reads per-method results
  out of the XML document SysTestConsole writes, and since the TDD-loop work it
  imported that parser from the eval oracle — `src/eval/oracle/systest.ts`.
  But `src/eval/**` is a dev-only tree that package.json keeps out of the
  published tarball (`"!dist/eval/**"`), so every `npm i -g d365fo-mcp` got a
  `sysTestRunner.js` importing a file that is not there, and the MCP server died
  on load with the whole tool surface gone.

  Nothing in the repo could see it: typecheck, lint and the test suite all
  resolve against `src/`, where the excluded tree is present. It only exists in
  the tarball.

  The parser moved to `src/tools/sdlc/sysTestXml.ts` — beside the runner that
  loads it, inside a published tree — and the eval oracle re-exports it, so the
  dependency now runs eval → tools and never back. The published `files` list is
  unchanged; the eval tree stays out.

  `tests/packaging/publishedFiles.test.ts` now walks the import closure of every
  packed `dist/**/*.js` and fails on any specifier that resolves to a file the
  tarball excludes, so the next tree cut out of the package is covered too, not
  just this pair.

---

## [1.16.1] — 2026-09-01

### Fixed
- **`d365fo-mcp setup` died on a database lock it took out on itself.** Opening an
  existing large index hands the deferred `file_path` index builds to worker
  threads, and each worker opens its own *write* connection to the same file.
  `build-database` then sets `locking_mode = EXCLUSIVE` on the writer, which
  cannot coexist with a second writer — whoever lost the race failed with
  SQLITE_BUSY, on a machine where the build had already run for minutes. The
  script did call `closeReadPool()` first, exactly as that method's doc comment
  instructs, but the pool is not the only other connection the class opens: it
  drains readers and knows nothing about the workers.

  Three separate things were wrong and all three are fixed:
  - `XppSymbolIndex` takes `{ backgroundIndexBuilds: false }`, and both
    `build-database` and `build-fts` pass it. The worker exists to keep the
    server's event loop answering; a one-shot CLI has no event loop to protect,
    so it builds inline on the connection that already holds the lock.
  - The worker dispatch no longer *assumes* WAL — it checks `journal_mode` and
    refuses to spawn off it. Build scripts switch to `journal_mode = MEMORY` two
    steps later, where a second connection cannot work by construction, so the
    race is now closed even if a future caller forgets the flag.
  - `closeReadPool()` documents what it does not cover and warns on stderr when
    it is called with index builds still running; `close()` tears them down.

  Deliberately not fixed by raising `busy_timeout` (masks the race) or by
  retrying `createFTSTriggers` (one of many places that hit the same lock).

### Changed
- Build scripts defer the `file_path` indexes past their bulk load
  (`{ deferFilePathIndexes: true }`) and build them once at the end. Every row of
  the load previously maintained two extra B-trees, and a full rebuild threw the
  result away in `clear()` anyway.
- `XppSymbolIndex` accepts a `largeDbThresholdBytes` override. The existing tests
  could not have caught this bug: they run on databases far below the 200 MB
  threshold, where the worker never starts. With the threshold injectable, the
  worker path is reachable in a unit test — and the new tests fail against the
  old code.

---

## [1.16.0] — 2026-09-01

### Added
- **TDD for a TABLE method — the loop's most-asked task had no red-first path.**
  Across 1,593 real MCP calls the single most-requested X++ topic was the table
  Chain of Command contract (`validateWrite`, where `next` goes, `checkFailed` vs
  `error`, `orig()`): roughly thirty `get_knowledge` calls were variations of that
  one question. Both `prepare(mode="test")` and
  `generate_object(pattern="systest")` resolved **classes only**, so the rule a
  developer most wants to pin down could not be tested through the server at all.
  `prepare(mode="test", objectName="CustTable.validateWrite")` now resolves
  tables (dotted form included) and emits the scaffold call with
  `testTargetType: "table"` already set. The scaffold arranges a buffer with
  `initValue()`, asserts the boolean verdict **and** the infolog line the rule
  writes, and adds the ACCEPTING case beside the rejecting one — without it a rule
  that refuses every row passes its own test. Write methods get a transaction and
  a re-read from the database. Compiler-verified before it was written
  (`UtilElementType::Table`, `assertExpectedInfoLogMessage` after the act), and it
  costs no ListTools bytes: the parameter lives in the op-spec.
- **Six knowledge topics for constructs nothing could measure**: `lookups`,
  `global-class-statics`, `system-objects`, `report-print-destinations`,
  `document-attachments`, `rdl-design-expressions` — plus extensions to
  `query-object-model` (range vs filter on an outer join, the range expression
  language, `[QueryRangeFunction]`), `sysoperation` (the packed query parameter),
  `bp-rules` (`SuppressBPWarning`), `deprecated` (the RunBase lifecycle and its
  `#CurrentVersion` bump) and `ssrs-rdp-preprocess` (`AX_RdpPreProcessedId`).
- **The oracle harness is in the repo** (`npm run oracle:sweep|census|probe|members`).
  The census, the validator sweep and the xppc probe harness had lived only in
  session scratchpads: the measurements behind the compiler-verified wave could
  not be re-run. `--dry` runs the sweep against `tests/fixtures/oracles` so CI can
  hold the zero-error bar with no D365FO install.
- **The runtime oracle runs, and it discriminates.** X++ test code had never once
  executed in this project: `SysTestConsole.exe` stopped at `Login failed for user
  'AOSUser'`, diagnosed twice as a rotated credential and twice wrong — the shipped
  `SysTestConsole.exe.config` had simply never been configured for the machine. With
  the four `DataAccess.*` values copied from the AOS's own `web.config`, the runner
  opens a real AOS session. A passing run only proves the instrument is on, so a
  negative control was built and run in one pass: a deliberate assertion failure and
  a deliberate throw come back **failed** beside a passing method, and
  `parseSysTestXml` reports all three. That real failing document is committed as
  `tests/fixtures/systest/negative-control.xml` — every earlier parser test used
  synthetic XML, which only proves the parser handles what its author imagined.
  All twelve remaining goldens and every runtime-tagged case have since run:
  **0 of 120 cases are `golden_pending`, 0 are `systest_pending`**, both for the
  first time.

### Fixed
- **Thirty-one defects the golden-capture runs found, and a green 5,700-test suite
  could not.** Each eval case was implemented on the VM through the grounded tool
  path, which is the only thing in this repo that compares INTENT against OUTPUT;
  the test suite compares code against expectations someone already held. Twenty-one
  runs across the wave, and the passes are the least interesting part — these are
  the defects the runs produced on the way:
  - `create(class)` **silently dropped every multi-line method attribute block**.
    Attributes are syntactically optional, so xppc and xppbp stayed green — a data
    contract with no data members, a SysOperation dialog with no fields, and no
    message anywhere. It had already corrupted a committed golden
    (`L3-sysoperation-dialog-attributes` contained none of the five attributes its
    own README describes); that golden is removed and queued for re-capture, and a
    blast-radius audit confirmed it was the only one.
  - A member list **renamed methods out of existence**: the completion formatter
    printed the signature instead of the name, so `SysQuery::range` appeared as
    `#ISOCountryRegionCodes` and `RunBaseBatch.dialog()` as a doc-comment sentence.
    Runs concluded the APIs did not exist and worked around them.
  - `search(type="report")` **did not filter to reports** — the bridge's type map
    has no entry for that kind, so the query ran unfiltered and answered with
    tables and queries. Now enforced adapter-side, for every unmapped type.
  - `validate_code(mode="references")` reported **code that compiles** as errors:
    kernel enums (`AccessType`, `MenuItemType`, `JoinMode`) and a class calling its
    own statics — the only spelling X++ accepts. With `GROUNDING_ENFORCE` on, both
    would have refused the write.
  - `get_object_info(form, searchControl)` **did nothing**: implemented on the XML
    path while the bridge answers first, and every existing test used the
    explicit-`filePath` branch, which returns before the bridge.
  - `create(class)` doubled the prefix on any `_Extension` name already carrying
    one, making `SysQueryRangeUtil_Extension`-shaped names unreachable.
  - Two refusals **named a parameter the caller cannot send** (`query` on
    bp-moniker search, `baseObjectName` on `prepare`).
- **Five knowledge errors, all written in this same wave**, caught by the first
  independent use of the topics: `attachFile` takes nine arguments, not eight, and
  the short call compiles while storing the notes as the attachment name;
  `registerOverrideMethod` lives on the concrete `FormStringControl`, not
  `FormControl`/`FormReferenceControl`; `SysTableLookup` *does* have
  `addLookupMethod` (inherited); `infolog.num()` and `setPrefix` are not where the
  entry said to look for them; and RunBase needs `canRunInNewSession()` plus a
  retained `#CurrentList<n>` — "bump the version" alone makes saved batch jobs stop
  running rather than run wrong.
- **The lesson behind most of them:** "it compiles" is not "it is correct". The
  `attachFile` error came from a probe that passed eight arguments and built clean.
  For a call with optional tail parameters the compiler cannot answer the question
  being asked; read the signature and count. Now stated in the probe harness.
- **Seven validator false positives on Microsoft's own X++**, found by the first
  full-install sweep (105,686 files, 615 MB): `ATTR001` on an attribute argument
  carrying an inline comment (72 hits), `SEL010` on `validTimeState` used as an
  ordinary method name in the SysDa API (14), `FN001` on `new Info()` and on a
  local function shadowing a predefined name (7), `CS001` on a C#-looking type the
  file legally aliased with `using string = System.String;` (3, and 448 shipped
  files use that form), `COC003` on the lower-case `_extension` suffix the
  platform itself ships (1), `RPT001` on an abstract DP base class (1), and
  `SEL008` reading a select across a `#localmacro` boundary (1).
- The shared X++ lexer had **no tests**, which is how its documented "delimiters
  survive" contract could be false for `*/` without anyone noticing — the reason
  the `ATTR001` fix initially matched nothing. 16 tests now pin the behaviour.
- **The scoring oracle could diff a form against the menu item that opens it.**
  `resolveActualFile` matched on a lossy logical key with `find()` — first match
  wins — and `artifactKey` strips the `.Ax<Type>` infix, so a golden folder holding
  a form and its display menu item reduced both to one key. Swept over all 119
  committed golden folders: 10 artifacts mispair under canonical capture naming and
  18 under the other assignment of the undecorated filename, 8 of them outright
  cross-pairings — two unrelated objects compared against each other, or one
  artifact silently vanishing from the run. Pairing now resolves in three ranked
  stages (the golden's own filename, type-CHECKED · the identity each document
  DECLARES plus its root element · the legacy key with ties broken by type), and an
  undecidable pairing is **reported and scored missing, never guessed**. In the same
  pass: `canonicalizePrefix` could not see a prefix used as an INFIX, which is
  Microsoft's own `{Base}{Prefix}_Extension` convention — a differential sweep over
  326 golden files x 5 prefix specs shows that silently cost 7 golden folders, and a
  collision sweep over 7,095 identifiers adds no new collision. The fix proposed for
  this eight weeks ago in a corpus record was measured here and does **not** work.
- **Capture runs recorded `generated_artifacts: []` for eight weeks.** The CLI's
  golden-pending branch kept a private "what counts as an artifact" filter
  (`*.metadata.xml`) while the resolver accepted both shapes, and a capture points
  `--actual-dir` at an AOT folder, which holds bare `<Name>.xml`. One shared filter
  now, and the list is printed.
- **A golden captured before the writer documented classes can never match.** The
  create path started injecting a class-level `///` block in August; goldens
  captured in July could not be reproduced by any faithful re-run — 34 of the 159
  goldens carrying a class or interface `<Declaration>` have no doc comment, 32 of
  which the writer would inject into. The presence signal is **directional** now: a
  doc comment on the ACTUAL side only compares equal
  (`BPXmlDocNoDocumentationComments` fires on ABSENCE, and the content was already
  canonicalised to a placeholder), while one present in the GOLDEN and missing from
  the actual still fails — that is a real regression. Replayed over the whole
  corpus, this and a symmetric blank-line rule resolve 14 real false-mismatches
  across 69 stored `changed` entries and suppress nothing else. Deliberately not a
  batch re-capture: each case refreshes its own golden the next time it runs.
- **Report goldens were unreproducible by construction.** An AxReport carries its
  RDL inside CDATA and the RDL carries `rd:DataSourceID` / `rd:DataSetID` /
  `rd:ReportID`, minted afresh on every generation — text inside a payload, which a
  case's `ignore` globs cannot reach. Six committed goldens carry them. Masked at
  comparison time only; the stored artifact is never rewritten and a real design
  change still fails.
- **The report scaffold made a temp table's first column unique.**
  `buildPrimaryKeyIndex` always emits a unique index and the report path handed it
  `tableFields[0]` — which under `designStyle="GroupedWithTotals"` is by
  construction the GROUP key, so the second row in a group failed on a duplicate key
  at RUN time, from metadata that builds clean. A report temp table has no natural
  key; it is `RecId` now, confirmed on live scaffold output.
- **A corpus record had been silently dropped since July.** A writer put Windows
  paths into JSON without escaping the backslashes, so a strict parser rejected the
  whole document — and `loadJsonRecords` skips an unparseable file without a word.
  A record classified `TOOL_DEFECT` was therefore invisible to every cluster, report
  and held-out check for eight weeks: the improver had been ranking failures over a
  corpus it did not know was short. Repaired by **escaping only** — the separators
  the original writer dropped are not reconstructed, because guessing them would
  turn damaged data into something that reads as evidence.
  `tests/eval/corpusRecordsParse.test.ts` now fails on any unparseable record, and
  asserts the corpus is of real size so a broken path cannot make it pass forever.
- **A root element could be read out of an XML comment** (CodeQL,
  `js/incomplete-multi-character-sanitization`, 2 high). `aotRootElement` found the
  root by `replace()`-ing the prologue away, and a single-pass strip leaves an
  unterminated `<!--` in place — so the type deciding which golden pairs with which
  file could come out of a comment. Replaced with an ordered token scan; ordered
  alternation alone was not enough, which the new test caught before it was pushed.
  `tests/eval/oracleScoringIntegrity.test.ts` carried its own copy of both readers
  (the second alert) and imports the shipped ones now, so it cannot drift from the
  code under test.
- **Two `js/regex-injection` findings in the oracle CLIs** (high, CodeQL):
  `census.ts --grep` compiled its argument as a regex and is a literal substring
  match now; `xppcProbe.ts` interpolated a probe's class name into a regex, and the
  name is validated as an identifier before use. Testing that guard is what made it
  worth doing — the first version captured `Bad` out of `class Bad.Name`, a valid
  identifier producing an artifact whose `<Name>` disagrees with its own source,
  which is exactly the silence the harness exists to prevent.

- **An enum whose members were all 0 — and nothing said so.** `create(enum)`
  suppressed every explicit `<Value>` whenever the resolved mode was
  UseEnumValue=No, on the premise that "plain 0,1,2 numbering states nothing the
  order does not". The premise is false: an `<AxEnumValue>` with no `<Value>` is
  **0**, not the next ordinal. A four-tier ladder came out with None = Silver =
  Gold = Platinum = 0, compiled with 0 errors, passed xppbp and matched its golden,
  while `enum2int()` returned 0 for every tier — the runtime oracle is the only
  thing that could see it (2026-08-31, `L3-enum-field-form-downgrade-guard`,
  "expected False, actual True"). Every member now carries its number, the 0
  excepted, which is the shape the serialiser and all 3,913 shipped AxEnum files
  use. Two claims went with it, both checked rather than reasoned about: a census
  of shipped metadata (of 3,818 multi-member enums, exactly six omit `<Value>`
  everywhere, and all six are extensible) and an xppc probe on the VM —
  `IsExtensible=true` + `UseEnumValue=No` + non-positional values **compiles
  clean**, while the same enum with `UseEnumValue=Yes` fails with the documented
  message. So the knowledge entry's "an explicit `<Value>` forces UseEnumValue=Yes
  at compile time" was wrong, the refusal built on it is gone, and the one pairing
  xppc really rejects is the only one still refused.
- **A delete action that read as Cascade on disk and as nothing to the platform.**
  The XML writer emitted `<AxTableDeleteAction>` as Name → Table → DeleteAction,
  a shape copied from a C# object initialiser. All 126 entries Microsoft ships are
  Name → **DeleteAction** → Relation → Table, and the metadata deserializer drops
  a misordered element in silence — so the provider read the entry with
  DeleteAction at its default and the next bridge-backed `Update()` serialised it
  back without the element. The 2026-08-31 run recorded this as "the bridge
  destroyed the delete action"; the bridge only wrote back what it had been able
  to read. Canonical order now, `<Relation>` supported (`deleteActionRelation` —
  without it xppbp reports BPUpgradeMetadataDeleteAction), and re-sending the same
  action with a different type **rewrites it in place** instead of answering
  "already present — skipped", which is what left the run with no forward-only
  repair path at all.
- **A create scheduled its provider refresh before its own last write.** The table
  property reconcile patches the file on disk after the bridge create, but the
  refresh was requested *first*, so the provider rebuilt from the pre-patch bytes
  and the next modify's `flush()` saw a refresh newer than its own request and did
  nothing. The first bridge-backed `Update()` then wrote the cached copy over the
  patch — reproduction 1 of the same run (`CacheLookup=None`, gone). The refresh
  now happens after the last byte the call writes.
- **One object, three different names.** `create(class, xmlContent=…)` applied the
  model prefix to the file name and to the X++ declaration but not to the metadata
  `<Name>`, reported "Created" plus "Verified: on disk", and the next build died
  with "must be named X instead of Y to be consistent with its file name". The
  prefix rewrite now covers `<Name>` too, and a last gate before the write refuses
  any document whose file name, `<Name>` and declaration disagree — a build cycle
  earlier, and with all three spelled out. (The declaration is read through the
  shared X++ lexer: the first version matched the word "class" inside a `///`
  comment and refused correct creates, which the full suite caught the same hour.)
- **`CacheLookup=None` was an element the platform never writes** — and the entry
  that said otherwise cost two defects pointing opposite ways. The omitted-default
  table named `NotInTTS` as the value the AxTable serialiser leaves out. It is
  `None`: reflection over `Microsoft.Dynamics.AX.Metadata.Core.dll` gives
  `RecordCacheLevel.None = 0`, the .NET type default, and the census agrees — of
  the 1,444 `<CacheLookup>` elements in 6,995 shipped tables **not one says None**
  (Found 758 · NotInTTS 301 · FoundAndEmpty 209 · EntireTable 176), while 95 of the
  231 shipped Transaction tables carry no element at all, which IS None. So a
  create asking for `None` had an element patched in that every later metadata
  round trip normalised away again — the behaviour the 2026-08-31 run recorded as
  "a bridge modify destroys properties this server wrote" — and a create asking for
  `NotInTTS`, a real non-default value, was told it had been honoured and got None.
  Found by the verification run below: the new preservation guard fired on it, and
  a guard firing on a non-event is how the wrong default came to light. The guard
  now ignores any value whose absence means the same thing, so it cannot cry wolf.
  The other seven entries in that table were checked against the same census and
  are correct.
- **Two guards, because the class of defect matters more than the three
  instances.** Every bridge-backed write now compares the file before and after:
  a top-level property that vanished without being asked about is put back, in the
  position it held, and said so in the response. And "✅ Verified: on disk" is no
  longer the only claim a write makes — where the operation names an unambiguous
  result (a modify-property value, a delete action's type, an enum member's
  number), the value is looked for in the file that was actually written, and its
  absence is reported as a failure instead of a byte count.

### Changed
- Five new validator rules: `XML008` (an `AxTableExtension` carrying `<Methods>`,
  which the deserializer drops silently), `XML009` (a control bound to a field
  group the table does not declare — a full build catches it, an incremental build
  does not), `DOC001` (a bare `&` or `<` in a `///` comment → `BPXmlDocMalformed`;
  a **warning**, because Microsoft ships it too), `SET001`
  (`update_recordset`/`delete_from` with no `where`) and `OP001` (`&&` mixed with
  `||` unparenthesised — they have equal precedence in X++, unlike C#).
- Coverage fell to **core 90.8% / total 91.7%** mid-wave and finished at **core
  100% (65/65) / total 109/109**. Nine leaves were added for constructs the
  artifact-indexed taxonomy had no way to count, each starting `golden_pending`,
  and the number climbed one captured golden at a time. It was never 100% for those
  constructs before; there was nothing to count.
- Two standing claims in the docs were false and were quietly steering work: that
  the runtime oracle had never executed because `SysTestConsole.exe` gates on an
  interactive console (it does not — that was configuration drift), and the eval
  README's standing "capture the pending goldens" queue. Both closed. One survivor
  is left alone as out of scope: `src/server/serverMode.ts` still repeats the
  interactive-console claim in a tool-tiering rationale, where the tiering decision
  is unaffected but the sentence is wrong.
- `docs/XPP_LANGUAGE_COVERAGE_PLAN.md` is **deleted**, under the lifecycle rule it
  carried itself: the capture it was waiting on is done. The durable record is
  `eval/COVERAGE.md`, `eval/README.md`, the goldens' READMEs and this entry; its
  non-goals and still-open decisions moved to `docs/BACKLOG.md` rather than
  disappearing with it.

### Known issues
- `L3-warehouse-work-slice` has a captured golden and `build: 1`, but its corpus
  record still carries `bp_clean: null` — BP never ran for it. A small, real gap,
  named rather than papered over.
- Four defects the verification runs found or re-confirmed are **open, with
  issues**, all in the form/scaffold path and none of them touched by this
  release: the scaffold writes explicit child controls under a `<DataGroup>`-bound
  group, which its own `add-control` op-spec refuses (#977); `generateControls`
  changes nothing and the reported control count is not the number written (#978);
  `get_object_info(form)` hides the children of such a group, reporting 14 controls
  where the XML holds 16 (#979); and every scaffolded form starts BP-dirty because
  the tab captions are raw text (#980).

### Verified on the VM
All three write-path defects were re-run end to end through the grounded tool
path on the sandbox model, against a server running this build:

| Case | Score | What it proves |
|---|---|---|
| `L3-enum-field-form-downgrade-guard` | build 1 · golden 1 · **systest 3/3** | One `create(enum)` call — no `useEnumValue`, no `modify-enum-value` repair — wrote `<Value>1/2/3</Value>` and the runtime downgrade guard passes. The runtime oracle was the only thing that could ever see this defect. |
| `L2-event-handler-basic` | build 1 · golden 1 · **systest 2/2** | `create(class, xmlContent=…)` canonicalised all three identities instead of writing three different ones; the build that used to die with the naming-consistency error is 0 errors. `golden_match` is 1 against the untouched 2026-07-01 golden, which retires the plan to re-capture the seven other pre-doc-comment class goldens. |
| `L4-headerlines-document-slice` | build 1 · golden 1 | `<DeleteAction>Cascade</DeleteAction>` read back intact after the write, after **two** further bridge-backed `Update()` calls on the same table, and after a full rebuild — no guard needed, the ordering fix is a root fix. `BPUpgradeMetadataDeleteAction` is gone. The golden was re-captured from that build, so the two lines the fix PR had hand-repaired are now real captured bytes. |

Each run rolled the sandbox back and left a corpus record
(`eval/corpus/runs/2026-09-01T06__*__0fba518.json`).

---

## [1.15.0] — 2026-08-30

### Added
- **The TDD loop for X++: `prepare(mode="test")` and a red-first SysTest scaffold.**
  The server could teach SysTest and run a class; it could not help write one, and
  part of what it taught was an API the platform does not have.
  `generate_object(mode="pattern", pattern="systest")` now emits a `SysTestCase`
  subclass with one `[SysTestMethod]` per named method, each ending in
  `this.fail(...)` so the first run is red on purpose — a scaffolded test that
  passes before the behaviour exists has proven nothing about the assertion inside
  it. Only verified API is emitted (the second argument of `SysTestTarget` is a
  `utilElementType`, an expected exception is declared with
  `parmExceptionExpected`, and there is no rollback attribute because rollback is
  the default); the generated class compiles under xppc 7.0.7996.33 with 0 errors
  and 0 warnings. `prepare(mode="test")` answers in one call what used to take
  three tools and a guess: the methods worth covering with their real signatures,
  the test classes that already cover the target, whether the model references
  `TestEssentials`, the scaffold call, the red-first order and a grounding token.
  Its index lookup cost one measurement to get right — `parent_name = ? COLLATE
  NOCASE` cannot use the index on that column, so it degraded to a full scan of a
  2.5 GB table (74 s cold); plain equality with the existing nocase fallback is
  ~1 ms.
- **Ten more `validate_code(mode="syntax")` rules, taken from real compiler
  diagnostics** — static set 30 → 40. Each exists because xppc answered a probe,
  and each quotes that message in its fix text so the developer reads what the
  build would have said: `FN002` (a predefined function this platform removed —
  `corrFlagGet`, `dateMin`, `int2Enum` and friends read as AX 2012 habits),
  `BP006` (`pause`/`window`/`tableLock`/`changeSite`, which the compiler reports
  only as `Invalid token '10'`), `MAC001` (`#define X(1)` defines nothing),
  `SEL008` (order by / group by after the where of the same segment), `SEL009`
  (`in` with an inline container literal), `SEL010` (a select expression on a
  buffer whose name differs from its table), `ATTR001` (a non-literal attribute
  argument), `ATTR002` (`[SysObsolete]` without all three arguments), `EXT001`
  (a non-static extension-method class) and `KW001`. All ten were swept over
  7,649 shipped `AxClass`/`AxTable`/`AxForm` files — 51 MB of compiling X++ —
  and the sweep ends with zero error-severity findings.
- **Knowledge written from compiler probes rather than memory:**
  `runtime-functions` (~170 predefined functions by category with the argument
  counts the compiler stated, including the optional trailing parameters the
  language reference presents as fixed, the four variadic ones no arity rule may
  police, the five AX 2012 names that are gone and the four reported obsolete),
  `form-event-handlers` (built from the platform's own handlers: the sender of a
  `[FormEventHandler]` is `xFormRun`, not `FormRun`), `args-object`,
  `display-edit-methods`, `sysoperation-ui-attributes`, and three techniques for
  extending a report that already ships. Writing them disproved two things this
  repo already said — among them `xpp-class-rules`' claim that `display static`
  compiles, which came from a probe whose method name did not match its XML
  entry, so the body was never compiled.
- **Nine coverage leaves for the language surface the artifact taxonomy hid.**
  The old taxonomy asked whether the server can create each kind of AOT object,
  and the answer was yes for all 51 core leaves; it never asked whether the server
  knows what the **compiler** accepts inside them — which is where this wave found
  twenty-two wrong knowledge rules and five false-positive validator rules. Adding
  the question dropped core coverage to 86.4% on purpose before the VM goldens
  took it back to 100% (59/59); total closed to 100/100 once the mobile-app
  goldens were captured at the end of the cycle (see *Fixed*).
- **`object_patterns(domain="mobile-app")` — warehouse-app screen recipes, and the
  framework choice they hang on.** D365FO builds the SAME mobile device screens
  with **two frameworks**, and picking the wrong one is a rewrite rather than a
  refactor: `ProcessGuide` (current — controller → step → page builder → data
  processor → navigation agent → action, each one an extension point, and no
  `WHS` prefix because production and inventory flows use it too) and the legacy
  `WHSWorkExecuteDisplay` hierarchy (one `displayForm()` per `WHSWorkExecuteMode`
  that processes input, runs logic, increments the step and builds the next
  screen). Both are instantiated by `SysExtension` off the same attribute, so the
  only way to tell which owns a flow is what the registered class derives from —
  the new domain's list view leads with exactly that, then offers 7 recipes:
  `processguide-flow` (create a flow), `processguide-page-control` (add a control
  to a standard screen), `processguide-page-replace`, `processguide-step-insert`,
  `app-step-identity` (the step ID, icon and title the app shows — the step ID is
  the control name of the screen's primary input), `legacy-workexecutedisplay`,
  and `gs1-scan-input`. Each ships copy-ready X++, and every skeleton is run
  through the offline BP validator in CI — a template that emits BP-failing X++
  is worse than no template. The addition was paid for inside the same schema
  (redundant prose trimmed), so the ListTools budget is unchanged.
- **Knowledge topic `process-guide-framework`.** The class model and its traps:
  registration is by attribute, so a class with the right base and no attribute
  compiles and never runs; the base marks a screen complete on OK alone, so a
  screen that collects a value without overriding `isComplete` moves on before
  its validation ran; inserting a step means re-pointing BOTH edges of the route;
  an exception is the framework's rollback, not yours to catch.
- **Four eval cases for the mobile surface**, one per framework plus the two
  scanning halves: `L3-processguide-flow-slice`, `L2-processguide-page-control`,
  `L3-legacy-workexecutedisplay-extend` and the reframed
  `L3-warehouse-scan-resolve-slice`. All four were captured on the VM before this
  release shipped — see *Fixed*. A new VM-free gate,
  `tests/eval/mobileAppCaseGrounding.test.ts`, executes each case's own grounding
  calls and asserts the answer names what the case then asks the implementer to
  write — a case whose ground truth is missing now fails here instead of on the
  VM after a paid run. Coverage taxonomy gains `warehouse-app-screens`, the
  second of the two leaves this release adds to the closure queue.

- **Warehouse-scanner knowledge pack (SCM audit).** D365FO drives barcode
  scanners through Warehouse management, and the base was silent on it: querying
  `get_knowledge` for `barcode`, `gs1` or `scanning` returned *"No matching
  knowledge entries found"*, `item barcode` returned the **menus** topic (the
  token `item` hits the keyword `menu item`), `license plate` returned ISV
  **license codes**, and `scanner` returned **Electronic Reporting** — `scoreEntry`
  credits `token.includes(keyword)` and "scanner" contains "er". A wrong topic
  reads as authoritative, so this was worse than a gap. Two new topics close it:
  `warehouse-mobile-app` (the warehouse app is a stateless container protocol, not
  a form: screen state travels in the round-tripped payload and never in member
  variables; menu items and app steps are configured data, not AOT elements; work
  is posted through the work-execution hierarchy or it loses its undo) and
  `barcode-scanning` (printing and scanning share no code; a scan resolves through
  the barcode setup, never against `ItemId`; GS1-128 is parsed application
  identifier by application identifier with the FNC1 separator, never sliced at
  fixed offsets; a GTIN carries unit and pack quantity; an unresolved scan is a
  business case, not a throw). `warehouse-mobile-app` also covers the half that
  makes a scanner a scanner rather than a parser — it reads a code and then DOES
  something: what runs is chosen by the menu item's mode and activity
  (configuration, so "the scanner does nothing" is a setup question before it is
  an X++ one), the action must complete inside the one server call that received
  the scan (a device that walks out of range mid-conversation must not leave a
  half-posted document), it must be idempotent with the guard inside the
  transaction because devices retry and operators re-scan, and it ends in a
  document posted through the journal/posting framework rather than a raw insert.
  `warehouse-management` lost its one vague mobile
  line — it named a flow class that the audit could not confirm — and now points
  at both. Routing is pinned by regression tests, in both directions: the scanner
  queries above must land on the new topics, and the neighbours they used to be
  answered by must keep their own.
- **Eval case `L3-warehouse-scan-resolve-slice`** — GS1-128
  application-identifier parse, item-barcode resolution restricted to input codes,
  batch/serial applied through the `InventDim` find-or-create API, and the action
  itself: an inventory movement journal posted through the journal framework in a
  single transaction, idempotent on the action key. Fixed-offset slicing, an
  `ItemId` string compare, a raw `InventDim` insert, a direct journal-transaction
  insert and an idempotency guard outside the transaction each fail the case.
- **Coverage taxonomy leaves `warehouse-mobile-scanning` and
  `warehouse-app-screens`** (w2 each, total tier). The scanner half of WHS was
  uncovered while looking covered under `warehouse`, whose case exercises
  wave/work creation only; the screen half was not modelled at all. Both leaves
  are honest gaps rather than closures, so they reopened the total tier that the
  golden capture above had just closed: **core 59/59 (100%), total 98/100 (98%)**
  at the time, with both named in the weight-ordered closure queue. Both closed
  before the release — the four cases were captured on the VM and total reads
  **100/100** (see *Fixed*).
- **X++ language-core knowledge pack (Phase B).** The knowledge base was strong
  on frameworks and data access and silent on the language itself, so an agent
  could look up `SysOperation` but not how `switch` falls through. Seven new
  topics — `xpp-data-types`, `xpp-declarations`, `operators-precedence`,
  `switch-loops`, `attributes-authoring`, `intrinsic-functions`,
  `date-effective` — plus six expansions: `select-statement` (firstOnly
  variants, exists/notexists semi-join semantics), `xpp-class-rules` (no
  overloading, properties, generics or lambdas), `event-handlers` (delegate
  declaration vs eventhandler subscription, no firing-order guarantee), `coc`
  (next-in-try/catch PU21+, implicit system-method wrapping PU22+),
  `transactions` (the precise in-tts catchability matrix, replacing the
  overbroad "never try/catch inside tts"), `error-handling` (retry semantics,
  infolog discard, `finally` — and a correction: the literal is
  `DuplicateKeyException`, not "DuplicateKeyConflict").
- **Ten new `validate_code(mode="syntax")` rules (Phase C)**, taking the static
  set from 20 to 30. `CS001` rejects C# constructs that cannot compile in X++
  (`$"…"` interpolation, `=>` lambdas, `foreach`, `??`, the `string` type), each
  with the X++ equivalent in the fix message. `TTS002` catches a dead catch
  inside an open tts scope — only `Exception::UpdateConflict` and
  `DuplicateKeyException` reach an inner catch, everything else unwinds outside
  the transaction. `TTS003` flags a `retry` with no guard in its catch, which
  loops forever on a deterministic error. `SEL006` (index hint without
  `allowIndexHint(true)`, silently ignored) and `SEL007` (`left`/`right join`,
  `join…on` — SQL syntax X++ does not have). `RPT001`/`RPT002` catch SSRS data
  providers that compile clean and fail at report run time. A new
  `codeType="xml-report"` runs report-only checks (`RPT101` missing design node,
  `RPT102` dataset without `<Query>`) and pointedly does not run the X++ keyword
  rules over RDL CDATA. `FN001`'s fixed-arity catalog grew from 4 builtins to
  27, including `ssrsReportStr`'s two arguments — the missing-design-argument
  mistake now fails at write time instead of at build.
- **`object_patterns(domain="report")` — SSRS implementation recipes (Phase D).**
  Seven patterns (SimpleList, GroupedWithTotals, HeaderDetail, PreProcess,
  PrintMgmtFormLetter, QueryBased, UIBuilderDialog). Unlike a form pattern there
  is no pattern XML to validate, so a report pattern is a *recipe*: the object
  roster with base classes, the one `generate_object` scaffold call that
  produces it, method guidance, and the checks to run afterwards. Alongside it:
  `validate_object_naming(objectType="report")` warns when an AxReport name
  carries a companion-class suffix and returns the full roster;
  `generate_object(mode="scaffold", objectType="report")` gained `uiBuilder`,
  and its op-spec now advertises `aotQuery`, `callerTableName`, `preProcess`,
  `controllerType` and `uiBuilder` — all implemented already, none of them
  visible to an agent before.
- **Index warm-up at startup** (`INDEX_WARMUP`, `INDEX_WARMUP_BUDGET_MS`).
  87% of a 23-minute benchmark run was tool time over SQL that takes
  milliseconds once the pages are cached. Measured on the reference VM
  (1.19M symbols / 2.5 GB): the `idx_symbols_name` covering scan is 83 s cold
  and 0.11 s warm; the run's own 189 s search batch and 174 s first label search
  are that same cold cost. A worker thread now reads the hot indexes on its own
  connection, budget-capped and never awaited. It buys the session's first
  questions, not the whole session — the two databases are larger than the cache
  they compete for, and a build evicts them again.
- **A running tool call now says which phase it is in** (`SLOW_CALL_HEARTBEAT_MS`,
  default 30 s, 0 to turn it off). The phase block in the reply is only ever read
  afterwards, and the create that took 341 s reported all of it as
  `(unmeasured)` — so there was nothing to look at either way, during or after.
- **Op-spec topics for the build/verify/BP overrides.** `packagePath` on
  `build_d365fo_project`, `verify_d365fo_project` and `run_bp_check` was
  unpublished to pay for schema cost and had nowhere to be discovered — it
  points those tools at metadata outside the configured PackagesLocalDirectory
  and has no published equivalent, so the capability existed and nothing could
  tell a caller it was there.
- **Eval catalog 87 → 98 cases, and both coverage tiers closed at 100%**
  (core 51/51, total 89/89). Phase E added the grammar and reporting leaves,
  Phase F captured their goldens on the VM, five language cases and a final
  attribute/reflection case closed the queue — each built, xppbp-clean,
  golden-matched and rolled back on the VM.
- **Three scaffolds for extending a report that already ships**, closing the last
  G4 gap — the technique was knowledge-only, so an agent could read what to do
  and still had to hand-write it. `generate_object(mode="pattern", pattern=…)`
  now emits `report-dataset-extension`, `report-custom-design` and
  `report-menu-redirect`, each paired with a recipe in
  `object_patterns(domain="report")` (10 recipes now: seven that create a report,
  three that change one). Every emitted shape was compiled on the VM against real
  standard objects — `AssetBarCodeDP`/`AssetBarCodeTmp`,
  `AssetBarCodeController`, `SalesInvoiceController` — **with a negative control
  in the same build**, because a probe that reports nothing is not a probe that
  passed. Three details the compiler settled and the scaffolds now carry:
  - the dataset accessor is a *parameter*, never derived from the temp-table
    name: the platform's own `AssetBarCodeDP` spells its getter
    `geAssetBarCodeTmp`, a shipped typo. Give it and you get the bulk
    `[PostHandlerFor]` shape; omit it and you get the per-row
    `[DataEventHandler]`, which needs no accessor at all;
  - `linkPhysicalTableInstance` is load-bearing in the bulk shape — a temp-table
    buffer merely declared in the handler is a *different, empty* table, so the
    handler would appear to work while updating nothing;
  - a catalog recipe can no longer name a `generate_object` pattern that does not
    exist: `CODE_GEN_PATTERNS` is exported and the catalog gate checks every
    pattern name in the file against it.
- **Nine eval goldens captured on the VM**, taking core coverage from 86.4% back
  to 100% (59/59) — this time on goldens that exist rather than on leaves marked
  pending. Every artifact was written through the server's own
  `d365fo_file(action="create")` path (no hand-edited XML), full-built with xppc
  7.0.7996.33, checked with xppbp and rolled back; a golden is only committed out
  of a build that was clean. 15 files across `L2-runtime-functions-arity`,
  `L2-implicit-conversions`, `L2-select-find-options-joins`,
  `L2-args-record-caller`, `L2-display-edit-methods`,
  `L2-systest-authoring-basic`, `L3-form-event-handler-class`,
  `L3-sysoperation-dialog-attributes` and `L3-report-dataset-extension`, each with
  a README recording what it has to keep showing and what the capture taught.
  One case spec was wrong and the platform said so: `L2-display-edit-methods`
  asked for an `AxTableExtension`, and an `AxTableExtension` carries no
  `<Methods>` element at all — not one shipped table extension in ApplicationSuite
  has one — so display and edit methods on a table you do not own belong in an
  `[ExtensionOf(tableStr(…))] final class`.

### Fixed
- **`run_systest_class` was recorded as blocked by a platform limitation it does
  not have.** This repo stated that `SysTestConsole.exe` requires an interactive
  console session (an unconditional `WaitForDebugger`/`Console.ReadKey`). It does
  not: the binary documents `/unattended` in its own `/?` output, and with the
  flag it skips the prompt and reaches "Executing test(s) ...."  — the tool passes
  it now. What actually stopped a run on the reference VM is named instead of
  blamed on the test model: `Bin\SysTestConsole.exe.config` redirects
  `Microsoft.ApplicationInsights` to a version the install does not have, and once
  that is corrected the next assembly (`System.ValueTuple` 4.0.3.0) is correctly
  redirected but simply absent from `Bin`. Both are config-only fixes on the
  platform installation, so they are described rather than made here; the tool
  recognises the failure and explains it.
- **`barcode-scanning` told the agent to write a GS1 parser it must not write.**
  Inside a warehouse-app flow the platform parses GS1 before the scan reaches the
  flow — global prefix/group-separator/unknown-identifier options on Warehouse
  management parameters, the application-identifier list, and a bar-code data
  policy on the mobile device menu item for one scan filling several fields. The
  topic now leads with that, keeps the hand-written parser only for the paths
  with no menu item behind them (rich client, integrations), and adds the two
  facts that decide whether scanning works at all: the scanner hardware must add
  a recognised AIM prefix and convert the ASCII 29 group separator to a printable
  character, and multiple-field scanning changes *when* a flow has its values, so
  a custom step can be skipped. The eval case was reframed to match. Sourced from
  Microsoft's own documentation rather than recall.
- **`labels(action="search")` recommended labels that are not on disk.**
  `action="info"` has checked a single id against the `.label.txt` since August;
  search — the call an agent makes *before* it reuses a label — never did. One
  benchmark run took all three labels it needed from a single search, every one
  a resolvable index hit left behind by a rolled-back session and none of them
  on disk. xppc does not check labels, so the 115 s build passed and
  `run_bp_check` found them two steps later (`BPErrorUnknownLabel` ×2, plus two
  bogus `BPUnusedStrFmtArgument` — an unresolvable label reads as a format
  string with no placeholders). Recovery cost a second build and a second BP
  run. Search now confirms hits against disk, marks a phantom row, and never
  picks one as the recommendation.
- **An EDT read back its constructor default instead of its inherited
  `StringSize`.** `IMetadataProvider` returns an EDT exactly as its own XML
  declares it and fills in nothing it inherits, so a derived string EDT that
  declares no size reported 10: `ItemFreeTxt` is really 1000, `ItemId` and
  `CustAccount` really 20. The table reader carried the same defect and is the
  higher-traffic consumer — across ten core tables **310 of 564 string fields
  (55%) reported the wrong size**. A derived EDT that *declares* its own size is
  authoritative (228 in the shipped corpus do) and is left untouched; only the
  unset case is filled in. A follow-up audit also bound the two hand-rolled
  fallbacks by name: the CLR resolves a method token when it JITs the
  *containing* method, so the `MissingMethodException` they existed for surfaced
  one frame up and their inner catch never ran — verified on .NET Framework 4
  x64 against an assembly with the helper removed.
- **SSRS scaffolding produced reports that could not compile or bind.** The
  `ssrs-report-full` pattern emitted `ssrsReportStr(X, Design)` while every
  scaffolded AxReport names its design `Report`, and `ssrsReportStr` is
  compile-time checked against that name — so the generated controller could
  never compile against the generated report; a regression test now pins the two
  paths together. The pre-process scaffold paired a TempDB table with the wrong
  data-provider base, and the print-management controller did not implement the
  abstract `runPrintMgmt`, so it did not compile. Report EDT resolution is now
  model-aware: a field of that name already in the target model wins, and a
  candidate that is another model's prefix glued onto the field name is demoted
  — which is what made a bare `fieldsHint` pick an un-migrated
  `PlCorrNoteId` (`BPErrorEDTNotMigrated`).
- **Write-path gaps found while capturing a date-effective case on the VM:**
  `add-index`/`create` could not set `ValidTimeStateKey`/`Mode`, `add-field`
  handed the bridge the root EDT name for a Date EDT (`Data type mismatch`), and
  a `modify-property` with an empty value left an empty element behind.
- **Options a tool accepted and then quietly dropped.** An option silently
  ignored is worse than one refused, because the caller draws a conclusion from
  the absence. `get_object_info(objectType="table", options:{relations:true})`
  is read only by the bridge renderer; on the symbol-index and disk fallbacks
  the knobs were parsed, defaulted and dropped, so the answer came back with no
  relations and nothing to explain it — which reads as "this table has none".
  Those paths now name what they could not honour, and why. Separately,
  `workspace://active` and `workspace://files` rendered from the NON-blocking
  context snapshot and never read its pending flags, so a scan still running was
  reported as an empty result — at session start, exactly when the caches are
  cold, a workspace full of recent edits could come back as "no recent edits". A
  resource read is not on the latency path a tool call is, so it now waits.
- **`d365fo_file(action="create", objectType="table")` silently dropped
  `properties.fieldGroups`.** The `<FieldGroups>` block was a hardcoded literal
  holding only the five `Auto*` groups. A table with no groups of its own still
  builds clean, so this stayed invisible until the SimpleList form template
  emitted `<DataGroup>Overview</DataGroup>` and the build failed with *"Field
  group 'Overview' does not exist"* — on the **form**, pointing away from the
  table that had actually lost it.
- **`d365fo_file(action="create", objectType="form")` never resolved field
  control types**, so every grid column came out `AxFormStringControl` —
  invisible for a string field, and a build error for anything else (a date
  column fails with *"DataField: Data type mismatch"*, again naming the form
  rather than the type it disagrees with). The templates have accepted a
  `fieldTypes` map all along and `generate_object` supplies one; only this
  builder did not. It now resolves them off disk, which also covers a table
  written moments earlier in the same call and therefore absent from the symbol
  index. `createTablePropertyHonesty` needed no change and got none — it reads
  the XML that was actually written rather than a maintained capability list, so
  it stopped reporting field groups by itself, and its test now asserts that
  silence.
- **The knowledge base told agents to call two methods that do not exist.** Both
  were found by compiling what it recommends rather than by reading it again.
  `form-event-handlers` said a control lookup ends with `_e.CancelSuperCall()`;
  xppc answers *"Class 'FormControlEventArgs' does not contain a definition for
  'CancelSuperCall'"* — the args have to be narrowed to
  `FormControlCancelableSuperEventArgs` first (and a data source write is
  cancelled through its own `FormDataSourceCancelEventArgs.cancel(true)`).
  `report-extension-patterns` said a custom-design controller's `main()` calls
  `initArgs(...)`; there is no `initArgs` on `SrsReportRunController` or anywhere
  in its hierarchy. Shipped controllers use `parmArgs` + `parmReportName` +
  `startOperation`, which is what both the rule and the scaffold now do.
- **`run_systest_class` blamed the wrong thing for a failed database login.** It
  reported `Login failed for user '…'` as "a deployment credential", which sent
  the reader hunting a rotated password. On the machine this was recorded from,
  nothing had rotated: `Bin\SysTestConsole.exe.config` is the shipped template,
  never configured for that install, and it disagreed with the AOS's own
  `WebRoot\web.config` on **all four** DataAccess settings — database, user,
  server, and a password still reading `$CREDENTIAL_PLACEHOLDER$`. The tool now
  compares the two files itself and names the settings that differ, and it never
  puts the password in its answer: only "the shipped placeholder" or "set, N
  chars, not shown". Applying the fix edits the platform install and moves a
  secret between files, so it stays the operator's call — the four
  `systest_pending` eval cases remain pending, now with an accurate reason.

- **A write did not invalidate the workspace scan cache.** `WorkspaceScanner`'s
  own doc comment said its 15s TTL was "paired with invalidate() (called after
  writes)"; `invalidate()` had no production caller at all — only tests and its
  own `clearCache()` alias. So for up to 15 seconds after a create, the
  workspace-backed readers and the `workspace://files` / `workspace://active`
  resources could not see a file this same server had just written. The
  dispatcher now clears it at the same choke point that bumps the write epoch,
  which is the sibling cache with the same failure mode and the same fix.
- **Four served MCP methods were logged as if unimplemented.** The HTTP
  transport's `SILENT_PROBES` set carried `resources/list`,
  `resources/templates/list`, `prompts/list` and `logging/setLevel` under a
  comment reading "capability-probe methods that always return Method not
  found". All four are served — the first three since resources and prompts got
  handlers, and `logging/setLevel` by the SDK itself off the declared
  `logging: {}` capability, which is why no grep for a request schema in this
  repo ever found it. Nothing was broken for clients; what it cost was evidence.
  A client that reads `workspace://active` and one that ignores our resources
  produced byte-identical logs, and that difference is precisely the trigger two
  `docs/BACKLOG.md` entries (context-pipeline Phase 3b, VSIX shim) have been
  waiting on. The resource and prompt handlers now log each list/read
  themselves, so the signal survives stdio too — where VS Code and VS 2022, i.e.
  every target client, connect and the transport logs nothing per request.
  `SILENT_PROBES` is now pinned against the SDK's real handler registry.
- **Docs and the architecture diagram re-aligned with the code.** The numbers
  drift audit: the SVG still advertised 26 tools (it is 20 — the same fold this
  block documents), TESTING.md still said 23 tools and ~2,900 tests across ~220
  files (5,000+ across ~350), ARCHITECTURE.md carried a pre-fold "80 cases"
  (87), "~19 patterns + ~20 sub-patterns" (36 + 30), "11 static rules" (20),
  "31 modify ops" (27 distinct C# dispatcher ops) and a `/health` rate limit
  that does not exist (`/health` is exempt). MCP_TOOLS.md now documents
  `labels(action="update")` and `get_knowledge(kind="bp-moniker")`, the
  extension objectTypes of `get_object_info`, the per-mode tool counts
  (read-only 14 / write-only 9), and gained a short section on the 8 MCP
  prompts and 5 workspace resources nothing user-facing listed before. The
  heaviest table cells (`get_object_info`, `generate_object`, `d365fo_file`,
  `object_patterns`) were unpacked into bullet lists — same facts, readable
  shape. CUSTOM_EXTENSIONS.md and SETUP_AZURE.md stopped teaching the legacy
  `.env`/`PACKAGES_PATH` configuration as the primary route now that the
  wizard writes `config/d365fo-mcp.json`. Re-run against the Phase B–F work
  that landed after it: 87 → 98 eval cases, 20 → 30 static rules, coverage
  44/44 + 78/78 → 51/51 + 89/89, and the `object_patterns` report domain,
  report naming and `uiBuilder` scaffold documented for the first time.
- **Writes silently landed in whichever project scanned first.** When workspace
  heuristics resolved nothing, the `D365FO_SOLUTIONS_PATH` fallback pinned
  `all[0]` — so in a solution where several `.rnrproj` build one model (the
  ordinary D365FO shape: one real solution here has 190 projects across 31
  models, the largest model built by 20 of them), every file registered itself
  into an arbitrary project nobody chose, on every fresh session. The model still
  resolves — every candidate agrees on it — but the project is now left unset,
  and the projects it is between are NAMED: by `get_workspace_info` (`Project :
  (not selected — N projects build this model)` plus their file names) and by the
  create warning, which listed nothing before. `d365fo-mcp doctor` no longer
  prints the project that was deliberately not selected. When the scan root holds
  several custom models, the log now says the model was picked by scan order
  rather than deduced — the pick itself stands, because for many workspaces this
  scan is the only model source.
- **`get_workspace_info` answered a refused `projectName` with nothing else.**
  It is the first call of every session, and the parameter is one the agent is
  told to pass from context, so a miss is expected traffic — and it cost the whole
  call plus a round trip to ask again without the argument. The refusal now comes
  first, still with `isError` so it cannot read as a completed switch, followed by
  the workspace facts the call was made for.
- **A bridge provider that FAILED was reported as "object not found".**
  `PickProvider` swallowed the exception from both metadata providers and
  returned null, and every caller maps null to `-32001 Object not found`. So a
  metamodel mismatch, a `TypeLoadException` or an unreadable model reached the
  agent as "that object does not exist" — and an agent told an object is absent
  creates it, which is how you end up with two. The catch stays (the primary
  provider legitimately throws for an object only the UDE reference provider
  carries, and swallowing that is what makes the fallback work), but a failure is
  now remembered and surfaced when NEITHER provider said yes.
- Bridge write wrappers logged their exception to stderr and returned a plain
  failure message, bypassing the per-call failure sink the read wrappers use — so
  a write that threw reached the model with nothing saying the bridge was what
  broke. 27 of them now record into it. Same stderr line, same return shape.
- **`d365fo_file(action="generate")` produced X++ that could not compile.**
  `XmlTemplateGenerator` was declared twice — once in `createD365File.ts`, once
  in `generateD365Xml.ts` — with a comment on each half asserting the two were
  mirrors. They were not: **26 of the 27 shared methods had diverged**, every
  divergence a fix made on the create side that never reached the generate
  mirror. The one users could feel: the generate copy's "a member variable is a
  line ending in `;`" rule dropped `#Library` / `#define` / `#localmacro`
  directives out of a class declaration, so the XML it handed back referenced an
  undefined macro. The others were quieter and no smaller — the generate copy
  ignored `sourceCode` on tables entirely (methods and declaration never reached
  the XML), skipped self-reference normalisation on classes and data entities,
  and wrote `<DataField>undefined</DataField>` for the documented
  `fields: ["AccountNum"]` shape on a table extension.
  There is now ONE implementation, in `src/tools/xml/xmlTemplateGenerator.ts`,
  imported by both former homes and by `generateSmartReport`. Verified live
  against the VM: for a class carrying a `#Library` include, an enum and a
  security privilege, `generate` output and what `create` writes to disk are now
  identical **after line-ending normalisation** — same elements, same values,
  macro directives included. They are NOT byte-identical, and cannot be:
  `create` writes through `normalizeD365Xml` (LF to CRLF, trailing newline
  stripped) while `generate` returns the text unnormalised, so the same class
  measures 636 B returned against 668 B on disk. `generate` also does not apply
  the model-name prefix that `create` does, so the documented
  generate-then-create flow must pass the final name if it wants the same
  `<Name>`. An earlier claim of "byte-identical" here was wrong: the probe that
  produced it normalised `\r\n` and trailing whitespace away before comparing,
  i.e. it erased exactly the difference it was meant to detect.
  `tests/tools/xmlTemplateGeneratorSingleton.test.ts` fails if a second class or
  a second `generateAx*Xml` implementation ever appears — output-comparison
  tests cannot catch this, because a fork drifts in the methods nobody thought
  to compare.
- Seven rewrites moved onto the atomic write helper: in `createD365File.ts` the
  two post-create reconciliations and the primary create write; in
  `createLabel.ts` the `.label.txt` rewrite; in `renameLabel.ts` the `.label.txt`,
  the `.xpp` sources and the XML metadata it rewrites when a label id changes.
  A torn write to a `.label.txt` does not corrupt one label, it corrupts every
  label in that model's file, and that file has no undo outside git. The two
  remaining plain writes in `createLabel.ts` create a NEW file behind an
  `fs.access` miss and are correctly left alone.
- **`d365fo_file(action="create", objectType="table")` also dropped
  `properties.indexes`** — the third collection it lost after field groups, and
  the one with no way back: `createTablePropertyHonesty` correctly reported the
  loss and offered `add-index` as the repair, but that operation requires the C#
  bridge, so a create running on the XML-template path could not produce an index
  at all. `<Indexes>` is now rendered by a builder shared with the
  table-extension path, so the two cannot drift. `<Relations />` is still a
  literal and stays reported by that same honesty check.
- **The form templates named a field group they had no reason to believe
  existed.** `<DataGroup>Overview</DataGroup>` was hardcoded on the grid in three
  patterns. Binding a grid to a field group is right — shipped forms do it, and
  `CustGroup` and `VendGroup` both bind `Overview` — but naming a group the table
  does not declare is a build error, and an *incremental* build passes it
  silently, which is how it survived several captures. The builder now reads the
  bound table and omits the element only when it has **positively** established
  the group is absent; a table it cannot read leaves the binding alone, because
  absence of evidence is not evidence of absence.
- **Three goldens that could not build have been re-captured on the VM**, closing
  the "Fixture ⇄ golden mismatch" row of `eval/golden-build-verification.json`.
  `L1-form-basic`'s table golden did not satisfy its own case instruction, which
  asks for an `Overview` field group *and spells out why* ("a form whose grid
  names a field group the table does not declare fails FormPatternValidation at
  build time") — it carried `<FieldGroups />`, because the create path had
  silently dropped it. `L1-form-simplelistdetails`'s form carried a `<DataGroup>`
  with no sibling `<DataSource>`, so the group could not be resolved against any
  table. `L1-form-detailsmaster` needed no re-capture and went green once the
  fixture table was correct. All three now build clean in isolation, and
  `eval/fixtures/ConDemoNoteHeader.metadata.xml` is re-synchronised with the
  re-captured golden — a copy of a golden again rather than a hand repair of one.
  Golden re-verification: **93/100 clean over 224 artifacts** (was 57/65 over
  143; the catalog grew by 35 cases in between, so a third of it got its first
  isolated verdict here). Exactly three cases changed state — the three above.
  Nothing regressed.
- **`find_references` answered "0 references — symbol might be unused" for a
  method that is called twice.** With the cross-reference bridge down, the
  fallback matches call sites against `source_snippet`, which is a method's
  **first ten lines** by construction — so a call on line 11 or later of any
  caller is structurally invisible, and `WHSWorkExecuteDisplayAdjustIn.displayForm`
  (hundreds of lines) calls `buildAdjustIn` twice from well below the cut. An
  eval run whose scored requirement was "run `find_references` FIRST and record
  what you found" recorded a confident falsehood. The coverage gap first
  suspected was not the cause — Foundation has 351,660 method rows and
  `buildAdjustIn` is one of them. Intra-type calls, the commonest miss and the
  cheapest to recover, are now read from the declaring type's own source (one
  indexed lookup, at most three files, size-capped, best-effort); a degraded zero
  names its own blind spot instead of concluding "unused"; and an `ownerName` the
  fallback cannot honour is reported rather than swallowed — the note used to
  print only when no owner was given, so a caller who *did* scope the lookup got
  an unscoped answer that looked scoped.
- **`search` returned nothing for a multi-word query whose answer was in the
  index.** `search(query="ProcessGuide AdjustIn")` found 0 rows while
  `InventProcessGuideAdjustInController` — a name carrying both tokens — sat in
  the index and an exact-name search returned it. The substring-scan guard
  skipped every query containing whitespace, on the premise that "no name can
  contain a space": right about the SQL it guarded, wrong about the query, which
  never meant one verbatim string but *a name containing all of these* — one AND
  of LIKEs over the same single covering scan. A selective token is now defined
  in one place (at least 3 characters, at most 4 of them), so a query with
  nothing selective left still does not scan, and the term count is part of the
  statement-cache key, without which a two-token query would reuse the one-token
  statement. The eval run that hit this took the empty answer as evidence,
  targeted an obsolete class instead, caught the `[SysObsolete]` only as a
  compile warning, and rolled back.
- **`labels(action="create")` wrote labels under a file id nothing can
  reference.** A model named `fm-mcp` gets the label file id `fm-mcp`; create
  accepted it, wrote the label into every language file, reported success and
  advertised `literalStr("@fm-mcp:ScanContainer")` — a reference that resolves to
  nothing, because the hyphen ends the identifier. Two witnesses agreed the write
  was useless: `labels(action="info")` could not find the label it had just
  created, and xppbp raised `BPErrorLabelIsText`. The charset was never in doubt
  — `parseLabelReference` has always refused to parse `@fm-mcp:X` — the read side
  and the write side disagreed and the write side won silently. The create schema
  now rejects an unusable id and names the one that would work (`fm-mcp` →
  `fmmcp`) rather than restating the rule, the default pick prefers a
  referenceable file over the one named after the model, and the auto-label path
  returns null instead of a broken reference: the caller keeps its raw text and
  the BP advisory, which is worse copy but true.
- **`prepare` and `validate_object_naming` demanded opposite things, and no name
  satisfied both.** Extending `whsWorkExecuteDisplayChangeBatchDisp` — one of the
  camelCase classes the product ships — `prepare` refused the lowercase extension
  name ("Name must start with an uppercase letter (PascalCase)") while
  `validate_object_naming` refused the PascalCase one ("Class extension names
  must start with the base class name"), prescribing exactly the name `prepare`
  had just refused. The write succeeded at all only because
  `d365fo_file(action="create")` ignored the caller's input and derived the
  correct lowercase form itself. PascalCase is a rule for a name you **invent**;
  an extension name is derived from one you did not, and `{Base}{Prefix}_Extension`
  inherits its first letter from the base. `prepare` now defers to the base's
  casing when the proposed name starts with the object being changed, in both the
  `_Extension` and the dotted element-extension forms. A name that does not start
  with a letter at all is still an error, and a name the caller invented is still
  held to PascalCase. `validate_object_naming` is unchanged — it was the one in
  the right.
- **`object_patterns` truncated a recipe in half.** It ran on the generic
  5,000-character response cap: measured live, the mobile-app `processguide-flow`
  spec renders 9,328 characters and lost 4,406 of them — the `addActionControls`
  half of the page-builder skeleton and the entire silent-step skeleton never
  reached the agent, which rebuilt both from Microsoft source at several round
  trips each. A pattern recipe is a code skeleton, and half a skeleton is not a
  smaller answer but a wrong one; a round trip re-bills the whole cached context,
  so the cut cost more than it saved. The cap is 12,000, which clears the largest
  recipe in the catalog (next: `app-step-identity` at 3,853, report
  `PrintMgmtFormLetter` at 3,051) and still bounds a runaway render. The
  truncation advice is this tool's own now — the generic text pointed at
  `methodOffset`/`fieldsOffset`, parameters `object_patterns` does not accept, and
  this file already records that advice naming a knob the tool lacks gets
  followed. A ratchet test fails when a new recipe outgrows the cap, so the cap is
  raised deliberately with the measurement in hand rather than discovered by an
  agent silently reconstructing what it did not receive.
- **The `processguide-flow` skeleton routed through a confirm step it never
  creates.** The shipped recipe routed prompt → confirm → register → prompt and
  the eval case asked for the same cycle, but neither ever creates a confirm
  screen: the case names five artifacts and the pattern's own object roster four
  roles, none of them a confirm step. `classStr()` is compile-time checked, so the
  skeleton does not compile as printed — `classStr(MyDemoProcessGuideConfirmStep)`
  resolves to nothing — and there is no reusable framework confirm step to borrow,
  because every `ProcessGuide*Confirm*Step` in the product is process-specific
  with its own page builder. Both sides now route prompt → register → prompt, and
  the skeleton says why a route may name only steps the flow actually creates. The
  `processguide-page-replace` and `processguide-step-insert` recipes are untouched
  — they reference *standard* Microsoft confirm classes, which is the point of
  those patterns.
- **The four warehouse mobile-app goldens are captured**, so this release ships no
  `golden_pending` case from that wave. All four ran on the VM and passed —
  `L2-processguide-page-control` (1 artifact), `L3-processguide-flow-slice` (5),
  `L3-legacy-workexecutedisplay-extend` (1), `L3-warehouse-scan-resolve-slice`
  (1) — build clean and xppbp clean (0 errors / 0 warnings, incremental and full,
  plus an object-scoped BP check on every artifact). The two leaves those cases
  were opened for close with them: **core 59/59 (100%), total 100/100**, and the
  README badge follows. Their taxonomy notes still claimed "goldens pending VM
  capture" and are rewritten to what the runs actually showed — `coverage.test.ts`
  has a gate for exactly that lie, and 37 notes had told it before, one of them in
  the published `COVERAGE.md`. Two gaps the runs found are recorded in the corpus
  records and **not** fixed here: `validate_code(mode="references")` accepts
  `methodStr()` where xppc requires `staticMethodStr()` for a static method, and a
  stale `visibilityCache` in `metadata/modelDescriptor.ts` makes a `Descriptor`
  edit invisible for the rest of a server session.

### Changed
- **The compiler is the oracle for the validator now.** Measured against the
  platform this server writes for — 7,649 shipped files (51 MB of X++) swept
  through `runRules`, plus ~700 probe classes compiled by xppc — the validator
  used to report 5 error-severity findings on Microsoft's own compiling code. It
  now reports none while checking six times more. Two causes: every one of those
  false positives came from maskers that recognised only double-quoted strings
  (`strFind(text, ',', 1, len)` read as a wrong arity, a GUID mask as a C# `??`,
  an SQL string as a `left join`), so all five are replaced by one lexer in
  `src/utils/xppLexer.ts` that handles both quote styles, verbatim literals and
  doubled/escaped quotes while preserving offsets; and reserved words, intrinsics
  and function arities are now captured from the shipped parser and compiler
  assemblies into `eval/compiler-facts.snapshot.json` (115 keywords, 80
  intrinsics, 170 functions) instead of 28 hand-typed entries — so `FN001` knows
  that `date2Str` takes 7 **or** 8 arguments and that `strFmt`/`conIns`/`max`/`min`
  are variadic. Several rules were narrowed by the shipped code that disproved
  their old shape, `COC001` (which fired on new methods an extension class merely
  adds) among them.
- **Knowledge claims re-verified against xppc on the VM (Phase F).** `conIns`
  left `FIXED_ARITY_BUILTINS` (xppc accepts 2 and 4 arguments), `protected
  internal` compiles while `private protected` does not, `forceLaterals` is not
  a keyword, and the attribute is spelled `SrsReportParameterAttribute` per its
  own `<Name>`. Examples added to the SSRS and attribute topics against real
  symbols — 309 references audited, 0 defects.
- **A write no longer sweeps the whole metadata root to resolve its package.**
  `PackageResolver.buildMap()` reads every package directory, every descriptor
  and every subdirectory again — ~5 s on a 214-package PackagesLocalDirectory,
  paid on every write because both paths build a fresh resolver. It now probes
  `<root>/<modelName>` first (two readdirs): **5,073 ms → 6 ms**, agreeing with
  the full sweep on 211 of 212 models, and the sweep still runs for a package
  not named after its model. The fallback write path also names its phases, so
  a slow create can no longer attribute five minutes to `(unmeasured)`.
- The direct-XML writers moved out of `modifyD365File.ts` into
  `src/tools/write/directXmlWriters.ts`.
- An event-loop lag monitor ships behind `DEBUG_LOGGING`. The audit could
  measure the symptom — 268 real `labels` calls averaging 5.6 s server time
  while the FTS query inside them takes 6-11 ms, a first call after the
  handshake taking 1.3 s and the same call 18 ms eight seconds later, and the
  tool's own phase timer reporting 0.0 s throughout — but not the cause. Measured
  from outside on this VM with a warm OS file cache, the loop is barely blocked:
  three ~140 ms stalls in the first 5.5 s, 415 ms in total across 25 s, on top of
  a 1,749 ms `initialize`. The corpus averages come from cold caches, which
  cannot be recreated on demand. So rather than invent a fix for blocking that
  cannot currently be measured, the measurement now lives in the server.
- A successful bridge `create` no longer rebuilds the metadata provider twice.
  The C# dispatcher runs `RefreshProvider()` itself after `createObject` /
  `createSmartTable`, and the TypeScript side then scheduled and flushed another
  full `DiskProvider` rebuild of the same tree. The adapter now records the
  bridge-side refresh, and the second one runs only for the direct-XML create
  path, which genuinely has nothing else to schedule it. Measured live, A/B over
  the same call: create + 3 operations 5,754 → 5,452 ms and 3,455 → 3,138 ms.
- **The published tool surface is 20 tools, down from 23.** Every tool schema is
  sent on every request, so a merge only pays when the merged description is
  shorter than the sum of the parts. Three were, and each fold went into the tool
  that already owned the subject and already had the parameter:
  - `undo_last_modification` → **`d365fo_file(action="undo", filePath)`**.
    `filePath` was already there, the tool is already annotated destructive, and
    the warning that carried the tool — *git checkout HEAD discards ALL
    uncommitted changes to that file, not just the last edit* — moved with it.
  - `review_workspace_changes` → **`get_workspace_info(changes=true)`**. Both were
    local, read-only and about the same workspace. The description was corrected
    in the move: the retired tool advertised "BP violations, missing labels, CoC
    patterns" and its handler only ever ran `git diff HEAD --unified=3`. It also
    no longer needs a directory argument (it derives one from the workspace) and
    says plainly that there is nothing to show when the workspace is not a git
    work tree, instead of failing — 2 of its 7 recorded real calls failed exactly
    that way.
  - `trigger_db_sync` → **`build_d365fo_project(dbSync)`**, mirroring the existing
    `bpCheck` knob: a sync always follows a successful build, so it should not
    cost a second round trip. `dbSync: true` syncs the project's syncable
    objects (full-model when it has none); `dbSync: ["CustTable"]` syncs exactly
    those.
- Schema trims paying for the folds: `get_object_info` stopped inlining the
  object-type enum a second time inside `objects[]`, four discriminator
  parameters stopped restating the bullet list their own tool description already
  carries (`generate_object.mode`, `security_info.mode`, `object_patterns.domain`,
  `validate_code.mode`), and `update_symbol_index` dropped the half of its
  description that had become an essay. `ListTools` fell from 48,019 to 44,919
  characters.
- The base-object XML locator moved out of `modifyD365File.ts` into
  `src/utils/baseObjectXml.ts`. `generateSmartForm` had been importing a
  5,600-line write tool to read a form's XML; `tests/utils/layering.test.ts` now
  fails if a generator imports a write tool again (the 93-line write-anchor
  guard stays allowed and says why), and pins the two remaining upward imports
  so a third cannot appear unnoticed.

### Breaking
- **`undo_last_modification`, `review_workspace_changes` and `trigger_db_sync` are
  no longer published.** Any prompt, instruction file or `MCP_EXTRA_TOOLS` list
  that names one must be updated to the folded form above; this repo's own
  `.github/copilot-instructions.md` and system prompt were. All three names stay
  **routable**, so an agent still holding one gets its answer rather than an
  unknown-tool error — and `trigger_db_sync` remains the way to run a partial
  sync with no rebuild in front of it.

---

## [1.14.0] — 2026-08-24

_Reconstructed from `git log` and the release tag: this version shipped without
notes, so the entries below name what changed and why it mattered, not every commit._

### Added
- `d365fo_file`: `operations[]` on **`action="create"`** as well as modify, applied
  against the name the create actually wrote (which is not always the name passed —
  the model's naming style decides it).

### Changed
- **Round trips became the unit of optimisation.** A session audit fitted the real
  billing of a 19-minute agent session and established that cached context is
  re-billed on *every* request, so the number of calls a task needs dominates cost.
  The four dominant serial patterns gained plural forms, framing the caller cannot
  act on was removed from responses, four fixed costs came off every tool call, and
  schemas stopped advertising knobs nobody turns and stopped stating the same rule
  twice. `ListTools` fell to 25 tools / ~53 KB, and `MCP_TOOL_PROFILE=core` (18
  tools) arrived for setups that want less.
- Bridge metadata **reads now overlap**; writes stay exclusive. `SearchObjects` no
  longer materialises every collection's primary-key list per search.
- `d365fo_file`: a wrong parameter **shape** now answers with the operation's full
  contract instead of a bare validation message.
- Naming rules are one shared implementation, used by `prepare` as well as by
  `validate_object_naming`. The duplication that made unpublishing the latter look
  attractive is gone; the tool stays published because `prepare` never covered
  extensions.

### Fixed
- **Kernel enums were reported as hallucinated symbols.** 44 enum names that shipped
  metadata uses (`NoYes`, `TableGroup`, `AccessRight`, ...) have no AOT artifact, so
  an index-only existence check could not find them and failed a call it was in no
  position to judge. Such a check now warns instead of erroring.
- `add-entry-point` silently dropped `accessLevel`, granting Read only.
- FP002 crashed on a `Custom` form pattern and advised "undefined".
- The duplicate-call advisory called a legitimate re-read-after-write a loop.
- A bridge read that cannot print no longer takes the request loop down with it.

---

## [1.13.0] — 2026-08-21

### Added
- `d365fo_file`: `remove-control` (form / form-extension) and `remove-entry-point`
  (security-privilege) — the missing inverse of `add-control` and of the entry
  point `create` writes for `targetObject`, neither backed by a bridge op (no
  `RemoveControl`, and security objects have no bridge write path at all), so
  both are XML-only writers admitted through a new `XML_ONLY_MODIFY_PAIRS` gate
  in `bridgeAdapter.ts`. Plus `action="delete"` — removes an object's XML and
  un-registers it from every `.rnrproj` of the model that lists it.
- `d365fo_file`: `remove-diagnostic-suppression` and `add-diagnostic-suppression`
  (`ignore-diagnostic-list`) — add/remove a `<Diagnostic>` in a model's
  `{Model}_BPSuppressions.xml` by its `<Path>` (+ `<Moniker>` when the same path
  carries more than one). `add-diagnostic-suppression` builds the block with the
  same `buildSuppressionXml` the `get_knowledge(kind="bp-moniker",
  action="suppress")` render-only helper already used (that helper now points at
  this operation instead of telling you to paste the block by hand), refuses a
  duplicate (same path + moniker) instead of writing a second copy, and creates
  the file — and its `AxIgnoreDiagnosticList` folder — for a model that has
  never suppressed anything before, in the shape measured from the 339
  suppression lists of a shipped PackagesLocalDirectory. `delete` now also
  strips any suppression whose `<Path>` targets the object being deleted
  automatically, across **every** list in that folder (a model routinely carries
  several, under names tied to neither the model nor a convention), closing the
  gap where deleting an object by hand left its BP-check suppression behind,
  silencing a rule against nothing.

### Fixed
- One definition of `.rnrproj` include identity, on the add side too.
- An XML writer whose first-match replace ranged over a block whose collection also
  nests could land a write on the wrong object and still report success.

---

## [1.12.0] — 2026-08-17

_Reconstructed from `git log` and the release tag: this version shipped without
notes, so the entries below name what changed and why it mattered, not every commit._

### Added
- `get_knowledge(kind="bp-moniker")` — validate an exact best-practice moniker,
  search by scenario when there is no moniker yet, or render a `_BPSuppressions.xml`
  `<Diagnostic>` block. Backed by names extracted from the **local** D365FO install
  and regenerated per instance from that instance's own version, so it never invents
  a moniker or claims one from a different install.

### Fixed
- `add-control` on a **form extension**: values interpolated into the control XML are
  escaped, placement and refusal errors name the right source, a control is placed by
  resolving its parent, and files damaged by the old writer stay usable.
- `run_bp_check` / `build`: `-compilermetadata` points at the model store rather than
  the framework directory, and cleans up after itself.
- `search` falls back to LIKE when FTS5 returns **zero rows**, not only on a syntax
  error — bounded to the queries that fallback can actually answer.
- Guidance stopped telling agents to call method readers that are not published, and
  the class reader stopped promising method bodies a follow-up call cannot deliver.

---

## [1.11.0] — 2026-08-13

### Security
- **GHSA-8764-fh3m-wf7g — the documented Azure deploy path produced an
  unauthenticated public MCP endpoint.** The one-click template declared `apiKey`
  with `defaultValue: ""`, which flows into the App Service `API_KEY` setting.
  Empty makes `apiKeyAuth` a pass-through and the server bound `0.0.0.0`, so
  following the deploy steps as written served the whole read surface —
  including the `source_snippet` fields carrying the customer's own X++ — to
  anonymous callers. The hostname is not obscure either: it derives from the
  resource group name (`d365fo-mcp-server-<customer>.azurewebsites.net`) and
  appears in Certificate Transparency logs. Reported by Lucas Weber (CyberSec42)
  under coordinated disclosure; fixed in #897. `apiKey` became a required
  template parameter with `@minLength(32)`, `resolveBindHost()` now defaults the
  bind to `127.0.0.1` until `API_KEY` or `ALLOW_UNAUTHENTICATED` is set, and
  `authStartupError()` refuses to start when the resolved host is not loopback
  and nothing authenticates it.

  Affects **`<= 1.10.1`**. The advisory first named **1.10.2** as the patched
  version, and that version was never published — `package.json` on `main`
  carried it through the fix window, but the release shipped as **1.11.0**
  (npm, 2026-08-13). Anyone acting on the advisory was pointed at a version they
  could not install; corrected in the advisory on 2026-09-08. CVE requested, not
  yet assigned.

### Breaking
- **An HTTP server with no `API_KEY` binds `127.0.0.1` instead of `0.0.0.0`.** A
  keyless deployment that relied on being reachable from the network must set
  `API_KEY`, or `ALLOW_UNAUTHENTICATED=true` where authentication is enforced
  upstream (Easy Auth, Private Endpoint, authenticating proxy). Setting `HOST` to
  a public interface with neither is refused at startup. `NODE_ENV` is no longer
  read for this decision: the first guard fired only on `NODE_ENV=production`,
  which the Bicep template sets but the `.azure-pipelines/` deploy onto a
  hand-created App Service does not — leaving that path exactly as exposed as
  the one reported, with the guard silent throughout. Local development got
  quieter rather than louder: `npm start` with no key binds loopback and needs no
  new variable to do it.

### Changed
- `EXTENSION_PREFIX_SOURCE` is now the config key **`naming.prefixSource`**
  (`model` | `config`), asked in the advanced pass of the `naming` section
  (#893). It was `env-only` — a tier meant for values whose reader the
  wizard-managed JSON cannot honestly describe: the cross-model consent
  switches, re-read from the `.env` before every guard decision, and the lock
  heartbeat, read in a process the wizard never configures. This one is a static
  naming preference with no hot-reload path; it landed in that group only
  because registering it was how the docs generator stopped deleting it. The
  cost fell on multi-instance installs, where pinning a prefix meant adding an
  `instances/<name>/.env` holding one line next to the
  `instances/<name>/d365fo-mcp.json` holding everything else. Precedence is
  unchanged — the environment variable still works and still outranks the config
  file — and a legacy `.env` that sets it now migrates into the JSON instead of
  being skipped.

- `d365fo-mcp doctor` reported a prefix conflict that the server does not have
  to anyone who had already pinned their prefix, and offered as the fix the
  setting they had already applied. The check called `inferPrefixFromObjectNames`
  directly, one level below `getInferredModelPrefix`, which is where the pin is
  honoured. It now states the pinned value and names the model's own prefix as
  ignored rather than winning — and warns when the pin has nothing to pin
  because `naming.prefix` is empty.

### Added
- `validate_code`: **COC006** (a table CoC re-reading the record it already holds) and
  **FN001** (a fixed-arity built-in called with the wrong argument count).
- `prepare` answers for the table methods a **kernel type** declares.
- Knowledge: enum conversions documented, and an absent name admitted rather than
  guessed.

### Fixed
- **`extension_metadata` is written on a reindex, not only on a full build.** Until
  this, a field added to a table extension — or a method added to a CoC class — was
  invisible to every reader keyed on the base object until the next rebuild, and
  `resolve_references` reported it as an error that refuses the write carrying it.
- `create` discloses in the response the name the write actually used.
- A class-extension name in element style is rewritten rather than suffixed twice.
- `undo` removes the `.rnrproj` entry on the git path too.
- `run_bp_check` withholds the green tick when nothing has compiled the model.
- `labels` budgets searches by call count, on both verdicts.
- The index stopped trusting a `file_path` that points at the JSON cache.

---

## [1.10.1] — 2026-08-11

_Reconstructed from `git log` and the release tag: this version shipped without
notes, so the entries below name what changed and why it mattered, not every commit._

### Fixed
- Follow-ups to the 1.10.0 audit landing (PRs #889, #890). No tool-surface change.

---

## [1.10.0] — 2026-08-10

_The 2026-08-08 full-repo audit, executed as 23 PRs (#847-#869) plus follow-ups._

### Added
- `CHANGELOG.md` (this file).
- `biome.jsonc` + `npm run lint` — first linter in the project's history.
  Configured as an adoptable subset: rules where a hit is a defect or dead code
  are on, and every rule left off carries the finding count that made it
  unadoptable. Notably this is the only automated check `tests/` and `scripts/`
  receive — `tsconfig.json` `include` is `src/**/*` only.
- `.github/workflows/ci.yml` — `tsc --noEmit` fast-fail, the lint gate, v8 test
  coverage with an enforced ratchet, and the VM-free `*.integration.test.ts`
  tier, which previously had no runner at all.
- Knowledge topic **`extensible-enums`**: `IsExtensible=true` requires
  `UseEnumValue=No` and forbids `<Value>` elements. The create path has enforced
  that (and bypassed the C# bridge over it) since the beginning, but nothing
  taught it, so the only way to learn the rule was to ship XML that xppc rejects.
- `docs/KNOWLEDGE_AUTHORING.md` — how to get a knowledge topic past its three CI
  gates, including the snapshot scoping rule that blocks any new AOT reference.
- `tests/knowledge/entryIntegrity.test.ts` — gates knowledge-entry shape and, in
  particular, that every `related:` id resolves.
- `npm run config:docs -- --check` — fails when `docs/CONFIGURATION.md` has
  drifted from the setting registry.
- `docs/BACKLOG.md` restored: deleted by `5ef1413` with three items still open
  and never migrated, taking their deferral rationale and design sketches with it.
- First tests for four previously-uncovered risk modules: `securityPrivilegeXml`
  (the exact path of the silent empty-privilege incident), `formInfo` (561 lines,
  zero coverage, and the tool the agent reads control names from before every
  form extension), `repairFormControls`, and `fsExtensionScanner` (the fallback
  that exists to stop the agent shelling out to PowerShell).

### Fixed
- `get_method`'s Chain-of-Command template copied the base method's **default
  parameter values** into the wrapper signature — the exact defect `validate_code`
  reports as `COC001` and the `coc-authoring` topic forbids. It was also
  undetectable: the template strips access modifiers and `COC001`'s regex only
  fired on lines carrying one. Both halves fixed.
- Knowledge base said `curExt()` was deprecated (topic `deprecated`), mandated it
  (topic `multi-company`), and used it without comment (topic `direct-sql`) — and
  the stated "replacement" called `curExt()` itself while returning a different
  type. The `deprecated` topic now carries an explicit *NOT DEPRECATED* block for
  the APIs models most often hallucinate as obsolete.
- `crosscompany` container rule taught syntax that does not parse.
- Five dangling `related:` topic ids. The default (concise) formatter prints
  related ids without resolving them, so each one cost a wasted round trip.
- `docs/MCP_TOOLS.md`: 32 → **39** AOT object types, 25 → **31** modify
  operations, and `GROUNDING_ENFORCE` documented as defaulting **off** (it does).
- `docs/NEW_TOOL_CHECKLIST.md` rewritten — it had never been updated after
  `a49488a` moved tool schemas out of `mcpServer.ts`, so following it literally
  failed at three separate steps.
- `docs/CONFIGURATION.md` regeneration is now lossless. It had been hand-edited
  after generation, so `npm run config:docs` deleted three real environment
  variables (`EXTENSION_PREFIX_SOURCE`, `D365FO_CROSS_MODEL_WRITE_MODELS`,
  `D365FO_ALLOW_CROSS_MODEL_WRITE`) and reintroduced a wrong tool count.
- `QUICK_START.md` and `SETUP.md` disagreed on which setup scenario is D and
  which is E; two dead `SETUP.md#…` anchors.
- Every remaining place that still advertised the pre-consolidation tool
  surface. README's **first line** said "25 AI tools"; `MCP_EXTRA_TOOLS` was
  documented with `security_info,get_method` in README, `MCP_CONFIG.md` and the
  `server.extraTools` placeholder (which generates `CONFIGURATION.md`); `SETUP.md`
  promised the write-only companion exposes `get_method`; and
  `.github/copilot-instructions.md` — handed to the agent verbatim — taught
  `get_method(include="signature")` as *the* route to a CoC signature, which is a
  guaranteed unknown-tool call. `get_method`, `suggest_edt` and `batch_get_info`
  have been folded into `get_object_info`/`prepare` since 1.9.0; their handlers
  still route, so nothing broke loudly — it just cost a round trip each time.
- The tool-count gate could not see either shape that had drifted. It matched
  only a count directly adjacent to "tools", so `"25 AI tools"`,
  `"25 specialized MCP tools"` and `"18 tools instead of 25"` all passed. It now
  bridges up to three intervening words and reads the second number of a
  comparison, and a companion gate forbids naming a retired-but-routable tool in
  the eight files a reader or an agent is actually pointed at.
- `tests/utils/loadEnvDepth.test.ts` measured the developer's machine rather than
  `loadEnv`: with no config in the temp tree, precedence rule 4 falls back to
  `process.cwd()/.env`, which under vitest is the repo root. Any working
  (gitignored) `.env` therefore supplied a real `D365FO_PACKAGE_PATH` and the
  "no configuration anywhere" case failed locally while passing in CI. The test
  now runs from its own temp directory.

### Removed
- README's *"Keep the tool catalogue small"* section. The advice it carried
  (turn off unused tool sets; `MCP_TOOL_PROFILE=core`) is documented where it is
  configured — [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) and
  [`docs/MCP_CONFIG.md`](docs/MCP_CONFIG.md).

---

---

## [1.9.0] — 2026-08-07

### Changed
- **Round-trip cost work.** Per-call boilerplate cut out of tool responses;
  cached context is re-billed on every round trip, so payload trimming and
  round-trip elimination were both pursued.

### Fixed
- Guidance text no longer tells the agent to call tools that no longer exist.
- `setup` stopped writing `README.md` into the solutions folder.

## [1.8.5] — 2026-08-07
Write-anchor handling and `add-field` on enums.

## [1.8.4] — 2026-08-07
### Changed
- **Cross-model write consent moved to configuration** and extended to cover
  `create`. Consent deliberately lives in the environment rather than in a tool
  parameter: a parameter is something the agent can grant itself.

## [1.8.3] — 2026-08-07
### Added
- Writes into another custom model are refused by default, with the extension
  route in the active model offered instead.

## [1.8.2] — 2026-08-07
### Fixed
- `workspaceDetector` no longer silently picks the wrong `.rnrproj` when a
  solution holds several; ambiguous workspaces now resolve the model and list the
  candidates instead of guessing.
- Project-folder names corrected for enum extensions ("Base Enum Extensions"),
  menu items ("&lt;Kind&gt; Menu Items") and security duty/role extensions.
- `symbols.file_path` indexed; the prefix is taken from the active model.

## [1.8.1] — 2026-08-04
Test-timeout fix. (Tagged without a `package.json` bump — 1.8.0 → 1.8.2 in the
manifest.)

## [1.8.0] — 2026-08-04
### Added
- Bridge and DB handles are released on shutdown.
### Fixed
- Transport errors return under the client's own request id.
- Configuration loads before the modules that read it.
- Remaining single-op RPC dispatch gaps in the bridge.
- Three tool queries no longer scan the symbol table.
### Docs
- Architecture diagram corrected — the bridge is not the sole write path; the
  eval loop gets its own block.

## [1.7.0] — 2026-07-30
### Added
- `AxTable` audit system fields and `AllowRowVersionChangeTracking` exposed to
  the writers; `modify-property` for data entities.
- `AxDataEntityView` writer expresses change tracking, key naming, `IsPublic`
  and the canonical skeleton.
### Fixed
- Grounding: `Type::member` is recognised even when a local is named after the
  type; an unknown parameter list is distinguished from an empty one.
- Extension write gaps across table/form/data-entity extensions; base-table
  relations routed to `RelationExtensions`.
- `undo` no longer deletes `<Folder Include>` entries it never added.
- Labels are compiled with `labelc.exe` before the X++ compile.

## [1.6.0] — 2026-07-29
### Fixed
- `AosService` is found by scanning drives instead of assuming `K:`; platform is
  read per call rather than once at import.
- `prepare` walks the extends chain for inherited methods.
- A finished build is never replayed as a fresh result.
- `get_object_info` falls back to the symbol index when the bridge is silent.

## [1.5.2] / [1.5.1] / [1.5.0] — 2026-07-27
### Added
- `setup` generates `.mcp.json` and stages the Copilot setup files.
- Adaptive concurrency in metadata extraction.
### Changed
- Repo cleanup and doc consolidation (`5ef1413`) — this is the commit that
  deleted `docs/BACKLOG.md` and five other docs.

## [1.4.0] — 2026-07-23
### Fixed
- Line endings of bridge-written artifacts normalised.
- Query writer emits ranges instead of inventing a literal `Title`.
- Macro, aggregate-measurement and license-code writers corrected against what
  the Microsoft serializer actually produces.
- `get_object_info` for classes stopped rendering `/// <summary>` as the method
  signature.

## [1.3.0] — 2026-07-22
### Changed
- **`better-sqlite3` replaced with core `node:sqlite`** — removed the native
  build dependency that was blocking App Service startup.
### Fixed
- Search prioritises custom/ISV models so they are not buried under Microsoft
  objects.

## [1.2.0] — 2026-07-22
### Fixed
- `d365fo_file(modify)` stopped discarding parameters in silence.
- The create/generate path stopped emitting metadata that cannot build.
- The read/search/info tools stopped misreporting metadata.
- The golden oracle and `bp_clean` became honest measurements — a never-run BP
  check no longer reads as a pass.

## [1.1.0] — 2026-07-21
First iteration after the public release.

## [1.0.0] — 2026-07-21
First public release.
