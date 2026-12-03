/**
 * Op-spec lookup — the on-demand replacement for the parameter contracts that
 * used to be inlined in the `d365fo_file` and `generate_object` wire schemas.
 *
 * Issue #825: those two schemas were 18,5 KB of the 63 KB ListTools payload,
 * re-sent on every request, because each inlined a discriminated union of every
 * operation and its parameters. The discriminators (`action`, `operation`,
 * `objectType`, `mode`, `pattern`) stay in the schema as closed enums — the
 * parameters behind the one the agent picks are fetched here, once.
 *
 * Reachable as get_knowledge(kind="op-spec", topic="<operation|objectType|mode>");
 * every validation error that reports a missing parameter names that call, so
 * the contract is never more than one lookup away.
 */

import {
  D365FO_FILE_OP_SPECS,
  renderOpSpec,
  renderCreatePropertySpec,
} from './d365foFileOpSpecs.js';
import {
  GENERATE_OBJECT_MODE_SPECS,
  renderGenerateObjectSpec,
} from './generateObjectOpSpecs.js';
import { LABELS_OVERRIDE_PARAMS, renderLabelsOpSpec } from './labelsOpSpecs.js';
import { d365foFileTool } from '../../server/toolSchemas/d365foFile.js';

/**
 * Every objectType the schema offers, taken from the published enum so the
 * lookup answers for ALL of them — including the ones that take no extra
 * `properties`. Falling through to the index for a valid objectType would read
 * as "that type does not exist".
 */
const D365FO_FILE_OBJECT_TYPES: readonly string[] =
  (d365foFileTool.inputSchema.properties.objectType.enum as readonly string[]);

/** Tool-qualified topics (`d365fo_file.add-index`) resolve to the bare key. */
const TOOL_PREFIXES = ['d365fo_file.', 'd365fo_file:', 'generate_object.', 'generate_object:'];

/** Topics that resolve to the `labels` write-plumbing contract. */
const LABELS_TOPICS = ['labels', 'label', 'labels.create', 'labels.rename', 'create-label', 'labels.search', 'labels.exact'];

/**
 * Real questions that are not op-specs, answered with the tool that does answer them.
 *
 * These are asked, and the catalogue is the wrong reply: a caller who has just been
 * told "Final name: X (prefix auto-applied)" and wants to know how the prefix is
 * chosen reaches for topic="naming" or topic="prefix", gets back the full list of 30
 * modify operations, and is no closer — twice in one observed session, ~2 round trips
 * spent on a dead end at the exact moment the caller was already unsure about a name.
 */
const TOPIC_REDIRECTS: Record<string, string> = {
  // `delete` is an ACTION, not an operation, so it has no entry in
  // D365FO_FILE_OP_SPECS to resolve against — and it is the one action whose
  // contract a caller most wants before calling it. Without this it fell through
  // to the catalogue of 33 modify operations, none of which is what was asked.
  delete: 'delete',
  project: 'project',
  'create-project': 'project',
  'delete-project': 'project',
  'add-to-solution': 'project',
  solution: 'project',
  rnrproj: 'project',
  'delete-object': 'delete',
  'remove-object': 'delete',
  // build / verify / BP resolution overrides: accepted by the handlers, kept out
  // of the wire schema to pay for the folds. Without a topic they were
  // capabilities nobody could find.
  build: 'sdlc-overrides',
  'build_d365fo_project': 'sdlc-overrides',
  verify: 'sdlc-overrides',
  'verify_d365fo_project': 'sdlc-overrides',
  'run_bp_check': 'sdlc-overrides',
  'bp-check': 'sdlc-overrides',
  'sdlc-overrides': 'sdlc-overrides',
  'package-path': 'sdlc-overrides',
  model: 'model',
  models: 'model',
  'create-model': 'model',
  'delete-model': 'model',
  'rename-model': 'model',
  'model-lifecycle': 'model',
  naming: 'naming',
  prefix: 'naming',
  'object-naming': 'naming',
  'model-prefix': 'naming',
  'extension-prefix': 'naming',
  suffix: 'naming',
};

const REDIRECT_ANSWERS: Record<string, string> = {
  'sdlc-overrides': [
    'build_d365fo_project / verify_d365fo_project / run_bp_check — resolution overrides.',
    '',
    'These are ACCEPTED by the handlers but deliberately not in the published schema: they are',
    'auto-resolved on every ordinary call, and publishing them cost more than serving the rare',
    'call that overrides one. Pass them flat, alongside the documented parameters.',
    '',
    '  packagePath (string): packages root. The one worth knowing about — it is how you point a',
    '      build, a verify or a BP check at metadata that does NOT live under the configured',
    '      PackagesLocalDirectory. Published on run_bp_check, accepted-but-unpublished on the',
    '      other two; the behaviour is the same in all three.',
    '  packageName (string) [verify]: package name. Auto-resolved from the model name.',
    '  projectPath (string) [build]: legacy. Used ONLY to derive a model name when modelName is',
    '      absent — prefer modelName, which is published.',
    '  targetFilter (string), targetElementType (string) [run_bp_check]: the original',
    '      single-target form. `objects: [{objectName}]` is published and does the same job for',
    '      one object or many; reach for these only when you need xppbp\'s own element name',
    '      (e.g. targetElementType="DataEntityView").',
    '',
    'Everything else on these three tools is published — see the tool schema.',
  ].join('\n'),

  project: [
    'd365fo_file(action="project") — Visual Studio project operations. Pick one with params.operation:',
    '',
    '  create — new project + solution entry',
    '    REQUIRED projectName (string): folder/file name; letters, digits, space . _ - ( ) only.',
    '    optional modelName (auto-detected; standard Microsoft models refused).',
    '    optional projectsRoot: folder holding the project folders; inferred from the model\'s projects,',
    '      else solutionPath. Refused unless it already holds a .sln/.rnrproj.',
    '    optional solutionMode "auto"|"shared"|"per-project"|"none" (default auto). Auto detects the layout;',
    '      when it cannot tell it STOPS — ask the user, then re-run with shared or per-project.',
    '    optional solutionFile: shared mode, when the folder holds several .sln.',
    '    optional dependsOn (string[]): projects in the shared solution this one builds after',
    '      (written to the .sln — the .rnrproj has no such section). A name matching several projects is refused.',
    '    optional displayName (solution label; no double quotes or line breaks).',
    '    optional activate (default true): the next action="create" registers objects into it.',
    '    Never overwrites; a failed write removes what it created.',
    '    The .rnrproj comes from the project template of Visual Studio\'s Finance and Operations extension',
    '      (FinanceOperations.zip), else a built-in copy; the result\'s "template:" line says which. Its ⚠️',
    '      lines (e.g. build-tasks targets missing) mean the project may not build — tell the user.',
    '',
    '  delete — take a project out of its solution. Confirm with the user first.',
    '    REQUIRED projectPath, or projectName (+ projectsRoot / modelName).',
    '    optional removeFiles (default false): also delete the folder — only the project\'s own files',
    '      (.rnrproj, .vspscc, .user, bin, obj, per-project .sln); anything else refuses the',
    '      call with nothing changed. The project must be listed in a solution beside it.',
    '    Model metadata is never touched; elements no other project references are reported.',
    '',
    '  add-to-solution — register an EXISTING .rnrproj in a .sln (e.g. its entry was lost in a merge).',
    '    REQUIRED projectPath (the .rnrproj), or projectName (+ projectsRoot / modelName).',
    '    optional solutionMode "auto"|"shared"|"per-project" (default auto; stops when it cannot tell),',
    '      solutionFile (shared, when several .sln), dependsOn (string[], shared only), displayName.',
    '    Reads <ProjectGuid> from the .rnrproj and adds only the entry, its configuration lines and',
    '      dependencies to the .sln; the .rnrproj and every other .sln line are left as they are',
    '      (line endings and BOM kept). Already listed -> reported, nothing written. A GUID or path the',
    '      .sln holds for a different project is refused. To undo: operation="delete" (no removeFiles).',
    '',
    '  add-object — register existing objects in a project (objects of its own <Model> only)',
    '    REQUIRED objects[] ({objectType, objectName}, max 20) or objectType + objectName — the final',
    '      name, prefix included; the file must exist on disk.',
    '    optional projectPath (default: active project, kept in memory only — pass it after a restart;',
    '      an explicit one must be a known project), modelName, packagePath.',
    '    Label files: objectType="label-file", objectName = the label file id; languages are read from',
    '      the model\'s <id>_<lang>.xml descriptors (or pass languages[]).',
    '    .NET references: objectType="reference", objectName = the assembly (System.Security, or its full',
    '      name) -> <Reference Include>; no file lookup, no orphan check (remove-object works the same).',
    '',
    '  remove-object — unregister objects from a project; the files stay.',
    '    Same parameters as add-object, plus allowOrphan (default false): without it an object no other',
    '    project of the model references is refused, since it would leave Visual Studio.',
    '    Label files: removes each language\'s descriptor and .label.txt entries the project lists',
    '      (or only languages[]).',
    '',
    'Every operation refuses a path outside the configured solution roots (D365FO_SOLUTIONS_PATH,',
    '  workspacePath, solutionPath). A refusal is a configuration question for the user, not a path to retry.',
    'Reload the project/solution in Visual Studio afterwards if it is open.',
  ].join('\n'),

  model: [
    'Models — the whole lifecycle goes through objectType="model-descriptor" (a model IS its descriptor).',
    '',
    '  READ    get_object_info(objectType="model", name="<Model>")',
    '            descriptor properties, module references (each checked against the package folders present),',
    '            the models that reference it, reference cycles, object counts, VS projects.',
    '          get_object_info(objectType="model", name="*")',
    '            every custom model, plus problems: cycles, references to no package, duplicate Ids.',
    '            options:{includeStandard:true} lists Microsoft\'s too.',
    '',
    '  CREATE  d365fo_file(action="create", objectType="model-descriptor", objectName="<NewModel>", properties:{…})',
    '            contract: get_knowledge(kind="op-spec", topic="model-descriptor"). dryRun:true previews.',
    '',
    '  EDIT    d365fo_file(action="modify", objectType="model-descriptor", modelName="<Model>", operation=…)',
    '            add-module-reference / remove-module-reference  params:{moduleReference | internalsVisibleTo}',
    '            modify-property  params:{propertyPath, propertyValue} — Description, DisplayName, Publisher,',
    '              Layer, Version ("1.2.0.0") or one Version* part.',
    '',
    '  DELETE  d365fo_file(action="delete", objectType="model-descriptor", objectName="<Model>")',
    '            The name is REQUIRED (never the configured model). dryRun DEFAULTS TO TRUE: a plain call only',
    '            previews. Show the user the list, and only after they agree re-send with params:{dryRun:false}. Refused while the model still holds files, or while another model',
    '            references its package (only when it is the package\'s last model) — params:{force:true}',
    '            overrides both, after the user has seen the dry run. Refused always: a Microsoft model, a',
    '            model outside the write roots, a linked (junction) folder, and — like every write — a model',
    '            the cross-model guard does not allow. Removes the descriptor and the model folder, the',
    '            package folder too when it was its last model and holds nothing but build output; takes the',
    '            model\'s VS projects out of their solutions (project files stay); removes the model from',
    '            CUSTOM_MODELS / D365FO_CROSS_MODEL_WRITE_MODELS. Recovery is git restore only.',
    '',
    '  UNDO    d365fo_file(action="undo", filePath="<descriptor>") removes a model created this session',
    '            (descriptor, the empty folders, the configuration entries); reverts a descriptor edit via git.',
    '',
    '  RENAME / MOVE TO ANOTHER PACKAGE — not offered, on purpose. The name is in the descriptor file name,',
    '    its Name and ModelModule, the model and package folders, every other descriptor that references the',
    '    package, each .rnrproj <Model>, and files named after it — all of which a tool could rewrite. It is',
    '    ALSO in things no tool here can rewrite safely: label file ids and every @Id:Label that uses them,',
    '    object and extension names carrying the model name, the compiled package and its assembly name,',
    '    build pipelines and server configuration, and every environment where the model is already',
    '    installed (there a rename is a NEW model while the old one stays installed). A model that has not',
    '    left this machine and holds nothing yet is renamed by delete + create; anything else is a migration',
    '    the user plans, not a tool call.',
    '',
    'A descriptor change takes effect on a FULL build of the model: build_d365fo_project(modelName="<Model>").',
    'Never deploy or sync from here on a UDE environment — that stays with the developer.',
  ].join('\n'),

  delete: [
    'd365fo_file(action="delete") — remove an AOT object from the model.',
    '',
    'Removes the object XML from disk AND the <Content Include> entry from every .rnrproj of the',
    'model that lists it. Confirm with the user first, and run find_references first — every',
    'remaining reference becomes a compile error. Recovery is only partial: when the model directory',
    'is under git, d365fo_file(action="undo", filePath=…) restores the XML but NOT the project entries.',
    '',
    '  REQUIRED objectType (string): the same enum action="create" takes. It must match the AOT',
    '      folder the file actually sits in — a mismatch is refused, because the un-register step',
    '      builds its <Content Include> from it and would clean a different object.',
    '  REQUIRED objectName (string): base name; the model prefix is applied on a miss, so the name',
    '      passed to create resolves too. Optional when filePath is given (derived from the basename).',
    '  optional modelName (string): owning model — auto-detected when omitted.',
    '  optional filePath (string): absolute path to the .xml, bypassing lookup.',
    '  optional packagePath (string): packages root, for metadata outside PackagesLocalDirectory.',
    '  optional projectPath (string): a .rnrproj to include in the set searched for includes to remove.',
    '  optional groundingToken (string): from prepare(mode="change"). Required for *-extension',
    '      objects when GROUNDING_ENFORCE=true — the same gate create and modify apply.',
    '',
    'Refused, never silently skipped: an object that resolves to nothing (❌, so a wrong name is not',
    'read as a completed delete), an objectType that disagrees with the file\'s AOT folder, a file in',
    'a standard Microsoft model, one owned by a different custom model than the write anchor, and any',
    'path outside the allowed metadata roots. A project that lists the object but whose entry could',
    'not be removed is reported as ⚠️, never as "no project referenced it".',
    '',
    'Deleting a whole MODEL (objectType="model-descriptor"): get_knowledge(kind="op-spec", topic="model").',
    '',
    'Deleting a form control or a privilege entry point instead of a whole object:',
    '  get_knowledge(kind="op-spec", topic="remove-control")',
    '  get_knowledge(kind="op-spec", topic="remove-entry-point")',
  ].join('\n'),
  naming: [
    'Naming is not an op-spec — it is resolved per model, so ask the tools that know your model:',
    '',
    '  validate_object_naming(objectType, proposedName[, baseObjectName])',
    '      → the rules applied, the effective prefix and where it came from, and a conflict check.',
    '  get_workspace_info()',
    '      → the model, the effective prefix, and the extension token this server applies.',
    '  prepare(mode="create", objectName, objectType)',
    '      → the exact final name d365fo_file(action="create") will write, collision-checked.',
    '',
    'The short version:',
    '  • Pass the BASE name to d365fo_file(action="create") — the prefix is applied for you.',
    '    Do NOT pre-apply it and do NOT add a leading separator; both double up.',
    '  • The prefix is inferred from the model\'s own objects and beats EXTENSION_PREFIX.',
    '    Pin the configured value instead with naming.prefixSource=config.',
    '  • Regular objects keep the model\'s separator (ConSK_MyEnum); extension elements',
    '    use the PascalCase infix without one (MyTable.ConSkExtension,',
    '    MyTableConSk_Extension).',
  ].join('\n'),
};

function normalize(topic: string): string {
  let t = topic.trim();
  for (const prefix of TOOL_PREFIXES) {
    if (t.toLowerCase().startsWith(prefix)) {
      t = t.slice(prefix.length);
      break;
    }
  }
  return t.toLowerCase();
}

/** Case-insensitive key match against a spec registry. */
function findKey(registry: Record<string, unknown>, needle: string): string | undefined {
  return Object.keys(registry).find(k => k.toLowerCase() === needle);
}

/**
 * Resolution/placement params d365fo_file accepts for ANY action. They are not
 * in the published schema (they are auto-detected in the normal path and cost
 * ~370 B per request there), so they are documented here and accepted nested in
 * `params` — the dispatcher merges `{...args, ...args.params}`.
 */
const D365FO_FILE_OVERRIDE_PARAMS: Record<string, string> = {
  packageName: 'Package name — auto-resolved from modelName; pass only if they differ.',
  packagePath: 'Base package path (default: auto-detected PackagesLocalDirectory).',
  solutionPath: 'VS solution directory — used to find the .rnrproj when projectPath is unset.',
  workspacePath: '[modify] Workspace path used to locate the object file.',
  bpCheck:
    '[create|modify] true = run the best-practice check on the object in THIS call, ' +
    'instead of spending a round trip on run_bp_check afterwards. Off by default: ' +
    'xppbp needs the compiler and takes seconds, which is the wrong trade for the common case. ' +
    'The write result already carries an on-disk + .rnrproj verification without it.',
};

/**
 * True when `value` is the default the published d365fo_file schema declares for
 * the top-level parameter `key`.
 *
 * MCP clients fill schema defaults in before sending, so `overwrite: false`
 * arrived on every modify although no caller set it, and the silent-drop guard
 * answered "overwrite: IGNORED (not a recognised d365fo_file parameter) … Re-run
 * with the correct parameter name(s)" after a call that succeeded — 524 of 1,177
 * d365fo_file replies in one project's sessions. A value equal to the default
 * says nothing the caller chose, so there is nothing to report. A non-default
 * value (`overwrite: true` on modify) is still reported.
 */
export function isPublishedDefault(key: string, value: unknown): boolean {
  const prop = (d365foFileTool.inputSchema.properties as Record<string, { default?: unknown }>)[key];
  return prop !== undefined && 'default' in prop && prop.default === value;
}

/** Every topic the lookup answers, grouped for the index listing. */
export function opSpecTopics(): { modifyOperations: string[]; createObjectTypes: string[]; generateModes: string[] } {
  return {
    modifyOperations: Object.keys(D365FO_FILE_OP_SPECS),
    createObjectTypes: [...D365FO_FILE_OBJECT_TYPES],
    generateModes: Object.keys(GENERATE_OBJECT_MODE_SPECS),
  };
}

/** The catalogue returned when no topic (or an unrecognised one) is given. */
export function renderOpSpecIndex(unknownTopic?: string): string {
  const topics = opSpecTopics();
  const head = unknownTopic
    ? `No op-spec for topic '${unknownTopic}'. Ask for one of these instead:`
    : 'Op-spec lookup — get_knowledge(kind="op-spec", topic="<one of these>"):';
  return [
    head,
    '',
    'd365fo_file(action="modify") operations:',
    `  ${topics.modifyOperations.join(', ')}`,
    '',
    'd365fo_file(action="create") objectTypes (the `properties` contract):',
    `  ${topics.createObjectTypes.join(', ')}`,
    '',
    'generate_object modes:',
    `  ${topics.generateModes.join(', ')}`,
    '',
    'd365fo_file(action="delete") — the contract for removing an object (topic="delete").',
    'd365fo_file(action="project") — VS project ops: create, delete, add-to-solution, add-object, remove-object (topic="project").',
    'Models — create, edit, delete, list (objectType="model-descriptor"; topic="model").',
    '',
    'd365fo_file resolution overrides (any action, nested in `params`):',
    ...Object.entries(D365FO_FILE_OVERRIDE_PARAMS).map(([k, v]) => `  ${k}: ${v}`),
    '',
    'build / verify / run_bp_check resolution overrides (topic="sdlc-overrides", passed flat):',
    '  packagePath, packageName, projectPath, targetFilter, targetElementType',
    '',
    'labels write plumbing and exact search (topic="labels", nested in `params`):',
    `  ${Object.keys(LABELS_OVERRIDE_PARAMS).join(', ')}`,
  ].join('\n');
}

/**
 * The op-spec section `prepare` carries in its own output.
 *
 * Deferring the parameter contracts out of the wire schema (#825) traded schema
 * bytes for a DISCOVERY HOP: nearly every write flow then spent a round trip on
 * get_knowledge(kind="op-spec", …) — or, worse, a failed write that returned the
 * spec in its error. prepare already knows the objectType and, for a change, the
 * method, so it can hand the contract over in the call the agent was making
 * anyway. That is a few hundred bytes against a whole round trip.
 *
 * `operation` is used when the caller names one. Otherwise a change targeting a
 * method is going to write one, so add-method's contract is the right guess; a
 * change with no method has no confident guess and only gets the pointer.
 *
 * SEVERAL operations, not one. An ordinary table change is add-field AND
 * add-index AND add-field-to-field-group; rendering only the first still left
 * the agent to spend a get_knowledge(kind="op-spec") round trip on the rest,
 * which is the hop this section exists to remove (get_knowledge was called 186
 * times against 81 prepares in the sampled sessions). `operation` therefore
 * accepts a comma-separated string or an array — a clause in the wire schema
 * rather than a second parameter block, because ListTools bytes are billed
 * every session.
 */
function splitOperations(operation: unknown): string[] {
  const raw = Array.isArray(operation) ? operation : [operation];
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    for (const part of entry.split(',')) {
      const t = part.trim();
      // De-duplicate: "add-field,add-field" must not print the contract twice.
      if (t && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

export function renderPrepareOpSpec(args: {
  mode: 'change' | 'create';
  objectType?: string;
  operation?: string | string[];
  methodName?: string;
}): string[] {
  const { mode, objectType, operation, methodName } = args;
  const lines: string[] = [];

  if (mode === 'create') {
    if (!objectType) return lines;
    lines.push(`### Write contract — d365fo_file(action="create", objectType="${objectType}")`);
    lines.push(renderCreatePropertySpec(objectType));
    lines.push('');
    return lines;
  }

  const requested = splitOperations(operation);
  const resolved: string[] = [];
  const unknown: string[] = [];
  for (const name of requested) {
    const key = findKey(D365FO_FILE_OP_SPECS, normalize(name));
    if (key) {
      if (!resolved.includes(key)) resolved.push(key);
    } else {
      unknown.push(name);
    }
  }
  // A method-targeting change is going to write a method, so add-method is the
  // right guess when nothing resolved.
  if (resolved.length === 0 && methodName) resolved.push('add-method');

  if (resolved.length === 0) {
    lines.push(
      '### Write contract',
      'Pick the operation, then get_knowledge(kind="op-spec", topic="<operation>") for its parameters — ' +
      'or pass `operation` to prepare (comma-separated for several) and the contracts come back here.',
    );
    if (unknown.length > 0) {
      lines.push(`_No operation matched ${unknown.map(u => `"${u}"`).join(', ')}._`);
    }
    return lines;
  }

  for (const op of resolved) {
    lines.push(`### Write contract — d365fo_file(action="modify", operation="${op}")`);
    lines.push(renderOpSpec(op));
  }
  if (unknown.length > 0) {
    lines.push(
      `_No operation matched ${unknown.map(u => `"${u}"`).join(', ')} — ` +
      'get_knowledge(kind="op-spec") lists every operation name._',
    );
  }
  if (resolved.length > 1) {
    // The point of asking for several at once: they can also be WRITTEN at once.
    lines.push('_All of the above can go in ONE d365fo_file(action="modify") call via `operations[]` — add `atomic: true` to restore the file if one of them fails._');
  }

  lines.push('');
  return lines;
}

/**
 * Resolve one topic to its full parameter contract. Resolution order is
 * modify operation → generate_object mode → create objectType; the three key
 * spaces do not overlap, so the order only decides what an ambiguous future
 * key would hit.
 */
export function lookupOpSpec(topic?: string): string {
  if (!topic || !topic.trim()) return renderOpSpecIndex();
  const needle = normalize(topic);

  const operation = findKey(D365FO_FILE_OP_SPECS, needle);
  if (operation) return renderOpSpec(operation);

  const mode = findKey(GENERATE_OBJECT_MODE_SPECS, needle);
  if (mode) return renderGenerateObjectSpec(mode);

  const objectType = D365FO_FILE_OBJECT_TYPES.find(t => t.toLowerCase() === needle);
  if (objectType) return renderCreatePropertySpec(objectType);

  if (LABELS_TOPICS.includes(needle)) return renderLabelsOpSpec();

  const redirect = TOPIC_REDIRECTS[needle];
  if (redirect && REDIRECT_ANSWERS[redirect]) return REDIRECT_ANSWERS[redirect];

  return renderOpSpecIndex(topic);
}
