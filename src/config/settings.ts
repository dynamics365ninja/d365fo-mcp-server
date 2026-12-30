/**
 * Setting registry — the single source of truth for every configurable value.
 *
 * One entry per setting describes, in one place:
 *   • where it lives in config/d365fo-mcp.json (`path`, dotted)
 *   • which environment variable the runtime actually reads (`env`)
 *   • how to serialise it to that variable (`type`)
 *   • what to ask the user and how to explain it (`label` / `description`)
 *   • whether the setup wizard asks for it up front (`tier`)
 *
 * Everything else — the wizard, the config loader, the doctor and the docs
 * table — is generated from this list, so a new setting only has to be added
 * here. Purely operational variables the user should never have to set
 * (NODE_ENV, WEBSITES_PORT, CI/TERM detection, ENV_FILE, MCP_STDIO_MODE,
 * ALLOW_UNAUTHENTICATED) are deliberately absent: they are runtime/platform
 * inputs, not configuration.
 */

import { PATH_LIST_SEPARATOR, splitPathList } from '../utils/additionalMetadataPaths.js';
import { SQL_SETTINGS } from './sqlSettings.js';
import { TRACE_SETTINGS } from './traceSettings.js';
import { TFVC_SETTINGS } from './tfvcSettings.js';

export type SettingType = 'string' | 'path' | 'boolean' | 'int' | 'list' | 'pathList' | 'enum';

/**
 * basic = asked during setup · advanced = asked only in the advanced pass ·
 * secret = stored in config/secrets.json · env-only = documented environment
 * variable with no config-file key (see `path` below).
 */
export type SettingTier = 'basic' | 'advanced' | 'secret' | 'env-only';

export type SectionId =
  | 'environment'
  | 'workspace'
  | 'naming'
  | 'index'
  | 'server'
  | 'bridge'
  | 'sql'
  | 'trace'
  | 'tfvc'
  | 'behavior'
  | 'azure';

export interface SettingChoice {
  value: string;
  hint: string;
}

export interface Setting {
  /**
   * Dotted path inside the JSON config, e.g. "environment.packagePath".
   *
   * Absent for `env-only` settings: values whose reader is somewhere the
   * wizard-managed JSON cannot honestly describe — the lock heartbeat, read at
   * acquire time in a process the wizard never configures. A JSON key would
   * misrepresent when a change takes effect.
   *
   * The write policy (workspace.models, workspace.allowCrossModelWrite) used to
   * be env-only on the same grounds, being re-read before every guard decision.
   * reloadWritePolicy now re-reads the JSON config as well, so that reason is
   * gone — and keeping it in the .env alone put it in the package folder of an
   * npm installation, which every update replaces (#1332).
   *
   * "The runtime reads it straight from process.env" is NOT that reason — every
   * setting here does, via toEnvRecord. EXTENSION_PREFIX_SOURCE sat in this
   * group on that basis alone until #893, which cost a multi-instance install a
   * whole second configuration file for one static naming preference.
   *
   * env-only settings are still registered — without an entry the docs
   * generator silently drops them, which is how three cross-model variables
   * disappeared from docs/CONFIGURATION.md the last time it was regenerated.
   */
  path?: string;
  /** Environment variable the server/scripts read at runtime. */
  env: string;
  section: SectionId;
  tier: SettingTier;
  type: SettingType;
  /** Question shown by the wizard. */
  label: string;
  /** Why this exists and what changes when you set it — shown as a hint and in the docs. */
  description: string;
  /** Effective default when the value is absent; documented, never written blindly. */
  default?: string | number | boolean | string[];
  choices?: SettingChoice[];
  placeholder?: string;
  /** Wizard refuses an empty answer. */
  required?: boolean;
  /** Optional text validation in the interactive configuration prompts. */
  validate?: (value: string) => string | undefined;
}

export interface Section {
  id: SectionId;
  title: string;
  description: string;
}

export const SECTIONS: Section[] = [
  {
    id: 'environment',
    title: 'D365FO environment',
    description: 'Which developer box this is and where its X++ packages live.',
  },
  {
    id: 'workspace',
    title: 'Workspace',
    description: 'The model/project the server writes to. Auto-detected from the IDE when left empty.',
  },
  {
    id: 'naming',
    title: 'Naming convention',
    description: 'How generated objects, extensions and fields are named.',
  },
  {
    id: 'index',
    title: 'Metadata index',
    description: 'What gets extracted into the SQLite index and where it is stored.',
  },
  {
    id: 'server',
    title: 'Server runtime',
    description: 'Transport, timeouts and logging of the MCP server process.',
  },
  {
    id: 'bridge',
    title: 'C# bridge',
    description: 'The metadata-provider child process — the only write path to the AOT.',
  },
  {
    id: 'sql',
    title: 'AxDB SQL (optional)',
    description: 'Windows-authenticated SQL access to AxDB on a development VM, for debugging. What the agent reads is sent to your AI provider.',
  },
  {
    id: 'trace',
    title: 'ETW performance trace (optional)',
    description: 'Capture and analyse an ETW trace of X++ methods and SQL on this D365FO VM.',
  },
  {
    id: 'tfvc',
    title: 'TFVC source control (optional)',
    description: 'Pending changes, check-in and work items for metadata under Team Foundation Version Control.',
  },
  {
    id: 'behavior',
    title: 'Quality gates',
    description: 'Rules that block writes when generated code is not grounded or violates a pattern.',
  },
  {
    id: 'azure',
    title: 'Azure blob index',
    description: 'Downloading a pre-built index from blob storage instead of building it locally.',
  },
];

export const SETTINGS: Setting[] = [
  // ── environment ──────────────────────────────────────────────────────────
  {
    path: 'environment.type',
    env: 'D365FO_DEV_ENVIRONMENT_TYPE',
    section: 'environment',
    tier: 'basic',
    type: 'enum',
    label: 'Development environment type',
    description:
      'Classic AOSService VM ("traditional") or Unified Developer Experience / Power Platform Tools ("ude"). ' +
      'The wizard preselects the one it detects — UDE when XPP config files exist in ' +
      '%LOCALAPPDATA%\\Microsoft\\Dynamics365\\XPPConfig. Left unset, the server falls back to that same detection.',
    choices: [
      { value: 'traditional', hint: 'classic AOSService VM with PackagesLocalDirectory' },
      { value: 'ude', hint: 'Unified Developer Experience / Power Platform Tools' },
    ],
  },
  {
    path: 'environment.packagePath',
    env: 'D365FO_PACKAGE_PATH',
    section: 'environment',
    tier: 'basic',
    type: 'path',
    label: 'Packages root (PackagesLocalDirectory)',
    description:
      'AOT packages folder (PackagesLocalDirectory) used as the read-only source for indexing. ' +
      'Machine-wide on a traditional VM; UDE resolves it from the XPP config instead. ' +
      'Left empty, the server scans the machine\'s drives for AosService\\PackagesLocalDirectory — ' +
      'which volume that is depends on the VM image (K:, C:, J:, …).',
    placeholder: 'C:\\AOSService\\PackagesLocalDirectory',
  },
  {
    path: 'environment.scanDrives',
    env: 'D365FO_SCAN_DRIVES',
    section: 'environment',
    tier: 'advanced',
    type: 'string',
    label: 'Drive letters probed for AosService',
    description:
      'Comma-separated letters the packages-root scan probes when no packagePath is configured, e.g. "C,K". ' +
      'Empty probes C: to Z: — the letters that have ever held AosService first, the rest inside a 2 s budget. ' +
      'Set it on a machine with a disconnected mapped network drive: one stat on such a drive stalls for the ' +
      'SMB timeout, and the scan runs on the first tool call of a session.',
    placeholder: 'C,K',
  },
  {
    path: 'environment.customModels',
    env: 'CUSTOM_MODELS',
    section: 'environment',
    tier: 'basic',
    type: 'list',
    label: 'Custom model names',
    description:
      'Your own (non-Microsoft) models, comma-separated. They are indexed with priority and treated as writable. ' +
      'Find them in VS → Dynamics 365 → Model Management → View models. UDE detects these automatically. ' +
      'Re-read from the config file (or `.env`) while the server runs, so an edit applies without a restart.',
    placeholder: 'ContosoRobotics,ContosoBank',
  },
  {
    path: 'environment.modelScope',
    env: 'MODEL_SCOPE',
    section: 'environment',
    tier: 'advanced',
    type: 'list',
    label: 'Model scope for analysis answers',
    description:
      'The custom models (or packages) one project uses, comma-separated. When set, search, find_references and ' +
      'extension_info leave out results from custom models outside this list and say how many they left out. ' +
      'find_references does so only when it reads the symbol index: with a cross-reference database it lists every model. ' +
      'Microsoft and other standard models are never filtered. For a server that reads several custom ' +
      'repositories: set it per project, in that project\'s MCP server env. Empty = every model counts.',
    placeholder: 'ContosoExt,ContosoCore',
  },
  {
    path: 'environment.xppConfigName',
    env: 'XPP_CONFIG_NAME',
    section: 'environment',
    tier: 'basic',
    type: 'string',
    label: 'XPP config to pin (UDE)',
    description:
      'Name of a config file in %LOCALAPPDATA%\\Microsoft\\Dynamics365\\XPPConfig. Pinning one keeps the server on a ' +
      'specific environment/version; leave empty to always use the newest config.',
  },
  {
    path: 'environment.customPackagesPath',
    env: 'D365FO_CUSTOM_PACKAGES_PATH',
    section: 'environment',
    tier: 'advanced',
    type: 'path',
    label: 'Custom X++ root (UDE ModelStoreFolder)',
    description:
      'Where custom model XML is written and tracked by git. Normally read from the XPP config — override only when ' +
      'your working tree lives somewhere else.',
  },
  {
    path: 'environment.additionalMetadataPaths',
    env: 'D365FO_ADDITIONAL_METADATA_PATHS',
    section: 'environment',
    tier: 'advanced',
    type: 'pathList',
    label: 'Additional read-only metadata roots',
    description:
      'Folders with other teams\' models, for example a foundation repo and a regional repo. Their models are indexed ' +
      'and readable, and every write into them is refused. Order matters: after the writable root, the first folder ' +
      'that holds a package wins. Separated by ; in the environment variable. Re-index after changing it.',
  },
  {
    path: 'environment.microsoftPackagesPath',
    env: 'D365FO_MICROSOFT_PACKAGES_PATH',
    section: 'environment',
    tier: 'advanced',
    type: 'path',
    label: 'Microsoft X++ root (UDE FrameworkDirectory)',
    description: 'Read-only Microsoft packages folder. Normally read from the XPP config.',
  },
  {
    path: 'environment.dataverseUrl',
    env: 'D365FO_DATAVERSE_URL',
    section: 'environment',
    tier: 'basic',
    type: 'string',
    label: 'Dataverse environment URL (UDE)',
    description:
      'URL of the Dataverse environment your UDE belongs to, e.g. https://contoso-dev.crm.dynamics.com — not the ' +
      'Finance and Operations URL. run_systest_class sends tests to the cloud runtime through it, signing in as you ' +
      'in the browser. `pac org list` or the Power Platform admin center shows it.',
    placeholder: 'https://contoso-dev.crm.dynamics.com',
    validate: value => !value.trim() || /^https:\/\/[^/\s]+\/?$/i.test(value.trim())
      ? undefined
      : 'Enter the environment URL only, e.g. https://contoso-dev.crm.dynamics.com',
  },
  {
    env: 'D365FO_DATAVERSE_TOKEN_CACHE',
    section: 'environment',
    tier: 'env-only',
    type: 'string',
    label: 'Dataverse sign-in cache (UDE)',
    description:
      'Where the Dataverse sign-in of run_systest_class and the UDE deploy is kept between server processes, encrypted ' +
      'for the current Windows user (DPAPI, like az and pac). Default `%LOCALAPPDATA%/d365fo-mcp/dataverse-token-cache.bin`, ' +
      'so the browser opens only for the first sign-in and when the refresh token expires, which lets an unattended ' +
      'agent run tests. `off` keeps it in memory only, one browser sign-in per server process. Windows only.',
  },
  {
    path: 'environment.dataverseClientId',
    env: 'D365FO_DATAVERSE_CLIENT_ID',
    section: 'environment',
    tier: 'advanced',
    type: 'string',
    label: 'Client id for Dataverse sign-in (UDE)',
    description:
      'Public client (app registration) used to sign in to Dataverse. Defaults to Microsoft\'s sample Dataverse client, ' +
      'the one Power Platform Tools signs in with; set your own when your tenant blocks it. It needs the ' +
      'http://localhost redirect URI.',
    default: '51f81489-12ee-4a9e-aaae-a2591f45987d',
  },
  {
    path: 'environment.dataverseTenant',
    env: 'D365FO_DATAVERSE_TENANT',
    section: 'environment',
    tier: 'advanced',
    type: 'string',
    label: 'Tenant for Dataverse sign-in (UDE)',
    description:
      'Microsoft Entra tenant id or domain to sign in to. The default, "organizations", signs in to your home tenant; ' +
      'set the environment\'s tenant when you are a guest in it.',
    default: 'organizations',
  },

  // ── workspace ────────────────────────────────────────────────────────────
  {
    path: 'workspace.modelName',
    env: 'D365FO_MODEL_NAME',
    section: 'workspace',
    tier: 'basic',
    type: 'string',
    label: 'Target model for code generation',
    description:
      'The model new objects are created in. Leave empty to let the server detect it from the IDE workspace or the ' +
      '.rnrproj file — set it explicitly when one server instance always serves one model.',
  },
  {
    path: 'workspace.path',
    env: 'D365FO_WORKSPACE_PATH',
    section: 'workspace',
    tier: 'basic',
    type: 'path',
    label: 'Workspace path (…\\PackagesLocalDirectory\\<Package>\\<Model>)',
    description:
      'Two-level AOT path of the model being worked on. Used to resolve the package root and the write target when ' +
      'the IDE does not report a workspace.',
    placeholder: 'K:\\AosService\\PackagesLocalDirectory\\YourPackage\\YourModel',
  },
  {
    path: 'workspace.defaultTag',
    env: 'D365FO_DEFAULT_TAG',
    section: 'workspace',
    tier: 'advanced',
    type: 'string',
    label: 'Default <Tags> value for new objects and elements',
    description:
      'Written as <Tags> on every object d365fo_file creates (except classes, which have no Tags property) and on every element an add-* operation adds ' +
      '(field, relation, index, field group, enum value, method) when the call passes no tags of its own. ' +
      'Never overrides a tag that is already there; a call opts out with tags="". Several: "ABC-1, ABC-2". ' +
      'Leave empty to write no tag unless a call asks for one. Set it in the .env of this server instance for the work ' +
      'in hand and change it when that changes (the .env is read at start-up: restart the server).',
    placeholder: 'ABC-123',
  },
  {
    path: 'workspace.rulesPath',
    env: 'D365FO_RULES_PATH',
    section: 'workspace',
    tier: 'advanced',
    type: 'path',
    label: 'Folder of team rule files per object type',
    description:
      'A folder of markdown files with your team\'s rules for particular object types. Each file names the types ' +
      'it applies to in front matter (`objectTypes: [table, table-extension]`, the `objectType` values of ' +
      'd365fo_file). `prepare(mode="create"|"change")` includes the matching rules, and the first d365fo_file ' +
      'create or modify (or generate_object scaffold) of a matching type in a server session appends them once — for every client, including ' +
      'those that load scoped rule files only when the agent touches a matching file, which an MCP write never ' +
      'does. At most 4,000 characters are added to a reply. Files are re-read when they change. A missing folder ' +
      'is logged once and ignored. Leave empty for no rules.',
    placeholder: 'K:\\repos\\MySolution\\.d365fo-rules',
  },
  {
    path: 'workspace.projectMembership',
    env: 'D365FO_PROJECT_MEMBERSHIP',
    section: 'workspace',
    tier: 'advanced',
    type: 'enum',
    label: 'Which project a write registers an existing object in',
    description:
      'A write to an object that another project of the model already references adds a second reference to the ' +
      'active project. With "owner", an object referenced by exactly one other project stays there and the reply ' +
      'says so. New objects and objects in several projects are unaffected.',
    default: 'active',
    choices: [
      { value: 'active', hint: 'Register the object in the active project (default)' },
      { value: 'owner', hint: 'Leave it in the single project that already owns it' },
    ],
  },
  {
    path: 'workspace.solutionsPath',
    env: 'D365FO_SOLUTIONS_PATH',
    section: 'workspace',
    tier: 'basic',
    type: 'path',
    label: 'Folder scanned for .rnrproj projects',
    description:
      'Scanned once at startup so the server can switch model automatically when you open another solution or ' +
      'git branch. Optional, but it is what makes multi-project workspaces work without reconfiguring. ' +
      'The scan resolves the MODEL; it does not pick a project when several .rnrproj under it build that model — ' +
      'get_workspace_info then reports `Project : (not selected)` and names them, and anything that registers a ' +
      'file needs an explicit projectName/projectPath. Picking one meant every write landed in whichever project ' +
      'the scan saw first. With `workspace.modelName` set, only projects of that model are candidates. It is also ' +
      'the bound on which .rnrproj the server may write: `d365fo_file(action="project")` and the project ' +
      'registration done by create, modify, labels and generate_object all refuse a project that is not under ' +
      'this folder, the IDE\'s workspace/solution path, `workspace.solutionPath`, or the folder of ' +
      '`workspace.projectPath`. A project activated with `get_workspace_info(projectPath=…)` does not extend the ' +
      'bound — set this to the folder that holds your projects instead.',
    placeholder: 'K:\\repos\\MySolution\\projects',
  },
  {
    path: 'workspace.projectPath',
    env: 'D365FO_PROJECT_PATH',
    section: 'workspace',
    tier: 'advanced',
    type: 'path',
    label: 'Pinned .rnrproj file',
    description:
      'Forces one specific project instead of auto-detection. Rarely needed outside CI. Its folder counts as a ' +
      'solution root for project writes (see `workspace.solutionsPath`).',
  },
  {
    path: 'workspace.solutionPath',
    env: 'D365FO_SOLUTION_PATH',
    section: 'workspace',
    tier: 'advanced',
    type: 'path',
    label: 'Pinned .sln file',
    description: 'Forces one specific solution instead of auto-detection. Rarely needed outside CI.',
  },
  {
    path: 'workspace.models',
    env: 'D365FO_WORKSPACE_MODELS',
    section: 'workspace',
    tier: 'advanced',
    type: 'list',
    label: 'Other models developed in this workspace',
    description:
      'Comma-separated models this workspace develops besides the one its project targets — a test model, or the ' +
      'other models of a solution split into several. Writes into them are made, and registered in the project of ' +
      'that model, like writes into the main model. The models of every project in the active project\'s `.sln` count ' +
      'already, so this is for models whose projects are not in that solution, and for a workspace where no single ' +
      'project is detected or configured: no solution is read then. Any other custom model is refused ' +
      'and the extension route is offered instead — see ' +
      '[Objects owned by another model](CUSTOM_EXTENSIONS.md#objects-owned-by-another-model). Re-read from the ' +
      'config file (or `.env`) before every write, so an edit applies without a restart.',
    placeholder: 'ContosoCore,ContosoCoreTests',
  },
  {
    path: 'workspace.excludeModels',
    env: 'D365FO_WORKSPACE_EXCLUDE_MODELS',
    section: 'workspace',
    tier: 'advanced',
    type: 'list',
    label: 'Models this workspace does not develop, even if its solution builds them',
    description:
      'Comma-separated models to take out of this workspace\'s models, whatever the `.sln` or `workspace.models` ' +
      'says — typically ISV models shipped as source, which a build solution holds a project for only so that they ' +
      'compile. Writes into them are refused like writes into any other custom model, and the extension route is ' +
      'offered instead. The model of the workspace\'s own project cannot be excluded. Re-read from the config file ' +
      '(or `.env`) before every write.',
    placeholder: 'ContosoIsvCore,ContosoIsvReports',
  },
  {
    env: 'D365FO_CROSS_MODEL_WRITE_MODELS',
    section: 'workspace',
    tier: 'env-only',
    type: 'list',
    label: 'Models this workspace may also write into (older name)',
    description:
      'The older environment name of `workspace.models`, still honoured with the same meaning. Re-read from `.env` ' +
      'before every write. Creating a model with `d365fo_file` adds the new model here.',
  },
  {
    path: 'workspace.allowCrossModelWrite',
    env: 'D365FO_ALLOW_CROSS_MODEL_WRITE',
    section: 'workspace',
    tier: 'advanced',
    type: 'boolean',
    label: 'Allow writes into any other custom model',
    description:
      'Set to `true` to allow writes into **any** other custom model — the blanket form of `workspace.models`. ' +
      'Each such write carries a one-line note naming the model it went into.',
    default: false,
  },

  // ── naming ───────────────────────────────────────────────────────────────
  {
    path: 'naming.prefix',
    env: 'EXTENSION_PREFIX',
    section: 'naming',
    tier: 'basic',
    type: 'string',
    label: 'Extension prefix for custom objects',
    description:
      'Your ISV/customer prefix. Prepended to every generated object, field and method name and enforced by the ' +
      'naming validator, so BP checks pass on the first build. Used as the **fallback**: when the active model\'s ' +
      'existing objects already show a prefix, that one wins — see ' +
      '[Where the prefix comes from](CUSTOM_EXTENSIONS.md#where-the-prefix-comes-from). ' +
      'No prefix at all (a suffix convention)? Leave it empty and set `naming.prefixSource` to `none`; empty ' +
      'on its own still falls back to the model name.',
    placeholder: 'ISV_',
  },
  {
    path: 'naming.prefixSource',
    env: 'EXTENSION_PREFIX_SOURCE',
    section: 'naming',
    tier: 'advanced',
    type: 'enum',
    label: 'Where the prefix comes from',
    description:
      'Whether the effective prefix is learned from the active model\'s own objects or pinned to the configured ' +
      '`naming.prefix`. Pin it when one model carries several feature prefixes that share a stem — inference learns ' +
      'the shared stem, while the objects you write need the full one. `none` is for teams that use no prefix ' +
      '(e.g. a suffix convention with `naming.suffix`): new objects, fields and methods keep the name as given, ' +
      'and extension elements/classes embed the model name (CustTable.MyModel, CustTable_MyModel_Extension). ' +
      '`as-given` goes further: the server renames nothing, extensions included, and only refuses a name that ' +
      'cannot be an AOT name (no dot on an element extension, no `_Extension` on a class extension) — state the ' +
      'convention in the project\'s instruction file (AGENTS.md, CLAUDE.md, .github/copilot-instructions.md). See ' +
      '[Where the prefix comes from](CUSTOM_EXTENSIONS.md#where-the-prefix-comes-from).',
    default: 'model',
    choices: [
      { value: 'model', hint: 'the model\'s own objects decide, falling back to naming.prefix' },
      { value: 'config', hint: 'always naming.prefix, inference off (pre-1.8.2 behaviour)' },
      { value: 'none', hint: 'no prefix at all — names as given; extensions embed the model name' },
      { value: 'as-given', hint: 'never rename — every name as given, extensions too; convention in your instruction file' },
    ],
  },
  {
    path: 'naming.suffix',
    env: 'EXTENSION_SUFFIX',
    section: 'naming',
    tier: 'advanced',
    type: 'string',
    label: 'Extension suffix',
    description:
      'Optional suffix appended to new object names (MyTableZZ with suffix "ZZ"). Most projects use only a prefix — ' +
      'leave empty unless your convention requires one.',
  },
  {
    path: 'naming.labelPrefix',
    env: 'EXTENSION_LABEL_PREFIX',
    section: 'naming',
    tier: 'advanced',
    type: 'string',
    label: 'Company word for labels',
    description:
      'The word your company puts in front of the labels of new security privileges, duties, roles and data ' +
      'entities (`Contoso Rental journal maintain`), so users can tell them from standard ones. Not the object ' +
      'prefix: that is a code, this is a word people read. Advisory only: the server never rewrites a label, it names ' +
      'the word in `get_workspace_info` and warns when a create of one of those types has a label without it. ' +
      'Empty = no advice, no warning.',
    placeholder: 'Contoso',
  },
  {
    path: 'naming.extensionStyle',
    env: 'EXTENSION_NAMING_STYLE',
    section: 'naming',
    tier: 'advanced',
    type: 'enum',
    label: 'How extension elements are named',
    description:
      'Whether extension classes/elements embed the prefix (per the Microsoft prefix guideline) or the model name ' +
      '(the Visual Studio default). Use model-name when your model name is long but your prefix is a short abbreviation.',
    default: 'prefix',
    choices: [
      { value: 'prefix', hint: 'CustTable.CrExtension — embeds the extension prefix' },
      { value: 'model-name', hint: 'CustTable.ContosoRobotics — embeds the model name (VS default)' },
    ],
  },
  {
    path: 'naming.extensionClassStyle',
    env: 'EXTENSION_CLASS_NAMING_STYLE',
    section: 'naming',
    tier: 'advanced',
    type: 'enum',
    label: 'How extension CLASSES are named',
    description:
      'Overrides naming.extensionStyle for CoC extension classes only, leaving element extensions alone. ' +
      'Some conventions spell the two differently — Visual Studio elements (CustTable.ContosoRobotics) with ' +
      'prefix-style classes (CustTableCtso_Extension) — which a single style cannot express: it renames one ' +
      'or the other. Leave on inherit unless your convention names classes differently from elements.',
    default: 'inherit',
    choices: [
      { value: 'inherit', hint: 'follow naming.extensionStyle — the default, behaviour unchanged' },
      { value: 'prefix', hint: 'CustTableCtso_Extension — embeds the extension prefix, trailing' },
      { value: 'model-name', hint: 'CustTable_ContosoRobotics_Extension — embeds the model name' },
      { value: 'prefix-leading', hint: 'CtsoCustTable_Extension — embeds the extension prefix, leading (e.g. Avanade Development Guidelines)' },
    ],
  },
  {
    path: 'naming.elementNameFormat',
    env: 'EXTENSION_ELEMENT_NAME_FORMAT',
    section: 'naming',
    tier: 'advanced',
    type: 'string',
    label: 'Name format for element extensions',
    description:
      'A fixed name shape for every element extension (tables, forms, EDTs, enums, menus, menu items, security ' +
      'objects …), `{0}` = the extended object: `{0}.Contoso` names the InventTable extension `InventTable.Contoso`. ' +
      'Set, it replaces `naming.extensionStyle` for element extensions; create, prepare and validate_object_naming ' +
      'all apply it. Empty (the default) = the style decides, as before. See ' +
      '[Extension name formats](CUSTOM_EXTENSIONS.md#extension-name-formats).',
    placeholder: '{0}.Contoso',
  },
  {
    path: 'naming.classNameFormat',
    env: 'EXTENSION_CLASS_NAME_FORMAT',
    section: 'naming',
    tier: 'advanced',
    type: 'string',
    label: 'Name format for extension classes',
    description:
      'A fixed name shape for CoC extension classes, `{0}` = the extended object; `_Extension` is always appended: ' +
      '`Contoso_{0}Cls` names the SalesFormLetter extension `Contoso_SalesFormLetterCls_Extension`. Used for classes, ' +
      'and for tables and forms that have no format of their own. Which format applies depends on the TYPE of the ' +
      'extended object, which comes from the call (the `[ExtensionOf(tableStr(…))]` in sourceCode, or ' +
      '`properties.baseObjectType`) and is never guessed from a name. Set, it replaces `naming.extensionClassStyle`. ' +
      'Empty (the default) = the style decides, as before.',
    placeholder: 'Contoso_{0}Cls',
  },
  {
    path: 'naming.classNameFormatTable',
    env: 'EXTENSION_CLASS_NAME_FORMAT_TABLE',
    section: 'naming',
    tier: 'advanced',
    type: 'string',
    label: 'Name format for extension classes of tables',
    description:
      'Like `naming.classNameFormat`, for extension classes of TABLES (`[ExtensionOf(tableStr(…))]`); `_Extension` ' +
      'is appended: `Contoso_{0}Dbt` → `Contoso_InventTableDbt_Extension`. Empty = `naming.classNameFormat`.',
    placeholder: 'Contoso_{0}Dbt',
  },
  {
    path: 'naming.classNameFormatForm',
    env: 'EXTENSION_CLASS_NAME_FORMAT_FORM',
    section: 'naming',
    tier: 'advanced',
    type: 'string',
    label: 'Name format for extension classes of forms',
    description:
      'Like `naming.classNameFormat`, for extension classes of FORMS (`[ExtensionOf(formStr(…))]`); `_Extension` ' +
      'is appended: `Contoso_{0}Frm` → `Contoso_InventTableFrm_Extension`. Empty = `naming.classNameFormat`.',
    placeholder: 'Contoso_{0}Frm',
  },
  {
    path: 'naming.undefinedNameFormat',
    env: 'EXTENSION_NAME_FORMAT_UNDEFINED',
    section: 'naming',
    tier: 'advanced',
    type: 'enum',
    label: 'Extension classes no format defines',
    description:
      'Only read while an extension class name format is set. Decides the extension classes none of them defines — ' +
      'of form data sources and controls, views, data entities, maps …, and calls that do not state the extended ' +
      'object\'s type. `ask`: the tool does not invent a name; it answers "ask the user for the name and call again ' +
      'with an explicit name". `class-format`: `naming.classNameFormat` names them. An explicit full name (ending in ' +
      '`_Extension`) is accepted for these cases either way.',
    default: 'ask',
    choices: [
      { value: 'ask', hint: 'the tool asks for the name — the user decides' },
      { value: 'class-format', hint: 'naming.classNameFormat names them' },
    ],
  },

  // ── index ────────────────────────────────────────────────────────────────
  {
    path: 'index.extractMode',
    env: 'EXTRACT_MODE',
    section: 'index',
    tier: 'basic',
    type: 'enum',
    label: 'What to index',
    description:
      'Scope of the metadata extraction. "all" gives full cross-reference search over the standard application but ' +
      'takes 1–2 hours and produces a multi-GB database; "custom" indexes only your own models and finishes in minutes.',
    default: 'all',
    choices: [
      { value: 'all', hint: 'standard + custom — full search, 1–2 h build' },
      { value: 'custom', hint: 'custom models only — minutes' },
      { value: 'standard', hint: 'Microsoft models only' },
    ],
  },
  {
    path: 'index.includeLabels',
    env: 'INCLUDE_LABELS',
    section: 'index',
    tier: 'basic',
    type: 'boolean',
    label: 'Index label files',
    description:
      'Builds the labels database so labels(action="search") and label reuse work. Disabling it speeds up the build ' +
      'and shrinks the index, at the cost of label lookup.',
    default: true,
  },
  {
    path: 'index.reindexChangedOnStartup',
    env: 'REINDEX_CHANGED_ON_STARTUP',
    section: 'index',
    tier: 'advanced',
    type: 'boolean',
    label: 'Re-index changed custom models on start',
    description:
      'Shortly after start, re-index the files of the custom models of the workspace that changed while the server was ' +
      'not running (a git pull, a branch switch, a Visual Studio session), in the background, as ' +
      'update_symbol_index(model) does. Off = the index stays as it was until update_symbol_index runs.',
    default: true,
  },
  {
    path: 'index.reindexOnRead',
    env: 'REINDEX_ON_READ',
    section: 'index',
    tier: 'advanced',
    type: 'boolean',
    label: 'Re-index a changed file when it is read',
    description:
      'Before get_object_info reads an object of a custom model, compare its file with the one the index read and ' +
      're-index that file when it changed on disk (edited in Visual Studio, pulled with git, written by a script). ' +
      'Costs one index lookup and one file stat per read. Off = a read answers from the index until the file is ' +
      're-indexed.',
    default: false,
  },
  {
    path: 'index.watchCustomModels',
    env: 'WATCH_CUSTOM_MODELS',
    section: 'index',
    tier: 'advanced',
    type: 'boolean',
    label: 'Watch custom model folders',
    description:
      'Watch the folders of the custom models of the workspace while the server runs and re-index a changed file ' +
      'two seconds after it is written, so search and find_references see it too. More than 300 files at once (a ' +
      'branch switch) are left to update_symbol_index(model). Off = changes are picked up at the next start or by ' +
      'update_symbol_index.',
    default: false,
  },
  {
    path: 'index.labelLanguages',
    env: 'LABEL_LANGUAGES',
    section: 'index',
    tier: 'basic',
    type: 'list',
    label: 'Label languages to index',
    description:
      'Comma-separated language codes, or `all` for every language shipped with the model. Each extra language ' +
      'multiplies the label table (~125 MB apiece) — indexing only the languages you actually ship keeps the ' +
      'database small. `labels(action="create")` follows the same list: a translation for a language the label ' +
      'file does not have yet is written only when it is listed here (or passed in `languages`), and a new label ' +
      'file starts with every listed language.',
    // src/metadata/labelParser.ts reads this default straight off the registry:
    // it used to carry its own 'en-US,cs,sk,de' literal, so an unconfigured
    // build silently indexed four languages while this table promised one.
    default: ['en-US'],
    placeholder: 'en-US,cs,de',
  },
  {
    path: 'index.binaryIsvModels',
    env: 'BINARY_ISV_MODELS',
    section: 'index',
    tier: 'advanced',
    type: 'list',
    label: 'Binary ISV models to index (signatures only)',
    description:
      'ISV models shipped as compiled output only (bin\\*.dll, no object XML), as names or masks by module or ' +
      'model name (`ContosoIsv*,!ContosoIsvDemo`). `d365fo-mcp index` then dumps them with BinaryModelExtractor ' +
      '(Windows, built on first use with the .NET SDK) from the packages path and imports their signatures, ' +
      'forms, security and labels after the normal extraction, so a full rebuild no longer drops them. ' +
      'Empty = off. See docs/BINARY_ISV_MODELS.md.',
    placeholder: 'ContosoIsv*',
  },
  {
    path: 'index.binaryIsvDumpPath',
    env: 'BINARY_ISV_DUMP_PATH',
    section: 'index',
    tier: 'advanced',
    type: 'path',
    label: 'Prepared binary ISV dump folder',
    description:
      'A folder written by BinaryModelExtractor on another Windows machine or in a pipeline. When set, ' +
      '`d365fo-mcp index` imports it as it is instead of dumping on this machine, so it also works on Linux, ' +
      'macOS and UDE. Relative paths resolve from the installation (or instance) directory.',
  },
  {
    path: 'index.dbPath',
    env: 'DB_PATH',
    section: 'index',
    tier: 'advanced',
    type: 'path',
    label: 'Metadata database file',
    description: 'SQLite file holding the indexed X++ metadata. Relative paths resolve from the config file directory.',
    default: './data/xpp-metadata.db',
  },
  {
    path: 'index.labelsDbPath',
    env: 'LABELS_DB_PATH',
    section: 'index',
    tier: 'advanced',
    type: 'path',
    label: 'Labels database file',
    description:
      'Second SQLite file for labels (dual-database architecture keeps label writes from locking metadata reads). ' +
      'Defaults to <dbPath>-labels.db.',
    default: './data/xpp-metadata-labels.db',
  },
  {
    path: 'index.xrefSqlitePath',
    env: 'D365FO_XREF_SQLITE_PATH',
    section: 'index',
    tier: 'advanced',
    type: 'path',
    label: 'Cross-reference SQLite file',
    description:
      'A SQLite export of DYNAMICSXREFDB (tables Modules, Names, References; meta.schema 1) for a server without ' +
      'the C# bridge, e.g. a shared read-only server. find_references and the extension/event/API-usage lookups ' +
      'then answer from it instead of a name-based search; the bridge still takes precedence when it has the ' +
      'database. Opened read-only and immutable on first use: replace the file by rename, never in place (on Windows ' +
      'an open file cannot be renamed over: stop the server, replace the file, start it again). ' +
      'A missing or invalid file is logged and ignored. get_workspace_info shows its export date.',
  },
  {
    path: 'index.metadataPath',
    env: 'METADATA_PATH',
    section: 'index',
    tier: 'advanced',
    type: 'path',
    label: 'Extracted XML folder',
    description: 'Working folder for the XML dumped during extraction, before it is loaded into the database.',
    default: './extracted-metadata',
  },
  {
    path: 'index.storeObjectSource',
    env: 'STORE_OBJECT_SOURCE',
    section: 'index',
    tier: 'advanced',
    type: 'boolean',
    label: 'Store object XML in the index',
    description:
      'Keeps a copy of every object\'s original XML in the extracted JSON and, gzipped, in the database ' +
      '(object_source), so a server without the AOT files (a shared or Azure deployment) can still read objects. ' +
      'A server that has the metadata folders on disk reads the files themselves and does not need the copy; ' +
      'turning it off saves about 2 GB of extracted JSON and 0.4 GB of database per full standard + custom index. ' +
      'Takes effect at the next index build; a full rebuild (extractMode "all") removes copies already stored.',
    default: true,
  },
  {
    path: 'index.methodSourceFts',
    env: 'METHOD_SOURCE_FTS',
    section: 'index',
    tier: 'advanced',
    type: 'boolean',
    label: 'Full-text index of whole method bodies',
    description:
      'Adds a second full-text index over the complete source of every indexed method, so find_references ' +
      'without a cross-reference database finds a call or field use anywhere in a method, not only in its ' +
      'first ten lines. Kept in its own table (symbols_source_fts) so name searches keep their speed. ' +
      'Grows the database by about 0.25 bytes per byte of method source: roughly 0.15 GB for a full ' +
      'standard + custom index (measured on 640 MB of shipped method source). Takes effect at the next full ' +
      'index build, which fills the table (or drops it when turned off).',
    default: false,
  },
  {
    path: 'index.bpCatalogPath',
    env: 'BP_CATALOG_PATH',
    section: 'index',
    tier: 'advanced',
    type: 'path',
    label: 'BP moniker catalog file',
    description:
      'Per-instance JSON catalog of real BP-check monikers, extracted from this instance\'s own D365FO version ' +
      '(scripts/extract-bp-catalog.ps1). Falls back to the compiled-in snapshot when absent — this setting is only ' +
      'written once an instance has regenerated its own catalog.',
    // Deliberately no `default`. defaultPathEnv() projects every path setting
    // that has a string default onto process.env, which would make
    // BP_CATALOG_PATH permanently set — the "unset → compiled-in catalog"
    // branch in bpMonikers/loadCatalog() would be unreachable and every
    // install that has never regenerated a catalog (all existing ones, every
    // Linux deployment, every checkout) would warn about a missing file on
    // each start. ensureBpCatalogFresh writes the value after a successful
    // extraction instead, which is what the description above promises.
  },
  {
    path: 'index.labelSortOrder',
    env: 'LABEL_SORT_ORDER',
    section: 'index',
    tier: 'advanced',
    type: 'enum',
    label: 'Where new labels are inserted',
    description:
      'Alphabetical keeps .label.txt files sorted (smaller diffs, matches most teams); append adds new labels at the ' +
      'end of the file (preserves manual grouping).',
    default: 'alphabetical',
    choices: [
      { value: 'alphabetical', hint: 'insert in sorted position' },
      { value: 'append', hint: 'add at the end of the file' },
    ],
  },
  {
    path: 'index.computeStats',
    env: 'COMPUTE_STATS',
    section: 'index',
    tier: 'advanced',
    type: 'boolean',
    label: 'Compute usage statistics during build',
    description: 'Adds per-object usage counts used for ranking. Noticeably slows down large builds.',
    default: false,
  },

  // ── server ───────────────────────────────────────────────────────────────
  {
    path: 'server.mode',
    env: 'MCP_SERVER_MODE',
    section: 'server',
    tier: 'advanced',
    type: 'enum',
    label: 'Server mode',
    description:
      'Which half of the toolset this process exposes. "full" is a single local server; the hybrid deployment splits ' +
      'into an Azure "read-only" instance plus a local "write-only" companion that owns the C# bridge.',
    default: 'full',
    choices: [
      { value: 'full', hint: 'all tools — single local server' },
      { value: 'read-only', hint: 'search/inspect only — Azure-hosted shared index' },
      { value: 'write-only', hint: 'create/modify/build only — local companion' },
    ],
  },
  {
    path: 'server.toolProfile',
    env: 'MCP_TOOL_PROFILE',
    section: 'server',
    tier: 'advanced',
    type: 'enum',
    label: 'Tool profile',
    description:
      'How many tools this server advertises. "full" publishes all 23 (axdb_sql, trace_d365fo and tfvc only once configured). "core" publishes only the plan → discover → ' +
      'write → build → verify loop (18 tools) and leaves out the specialist ones (extension_info, analyze_code, ' +
      'validate_code, security_info, run_systest_class). Worth switching ' +
      'when the workspace runs several MCP servers at once: hosts stop sending the tool catalogue inline past a ' +
      'limit (VS Code: ~100 tools) and make the model search for tools first, which costs a round trip per tool.',
    default: 'full',
    choices: [
      { value: 'full', hint: 'all 23 tools' },
      { value: 'core', hint: '18-tool create-and-build loop' },
    ],
  },
  {
    path: 'server.extraTools',
    env: 'MCP_EXTRA_TOOLS',
    section: 'server',
    tier: 'advanced',
    type: 'list',
    label: 'Extra tools on top of the core profile',
    description:
      'Tool names to publish in addition to the core profile, e.g. security_info,run_systest_class. Ignored when ' +
      'the tool profile is "full".',
    placeholder: 'security_info,run_systest_class',
  },
  {
    path: 'server.port',
    env: 'PORT',
    section: 'server',
    tier: 'basic',
    type: 'int',
    label: 'HTTP port',
    description:
      'Port for the HTTP transport. Only relevant when clients connect over http://localhost:<port>/mcp/ — an IDE that ' +
      'spawns the server itself uses stdio and ignores this.',
    default: 8080,
  },
  {
    path: 'server.host',
    env: 'HOST',
    section: 'server',
    tier: 'advanced',
    type: 'string',
    label: 'HTTP bind address',
    description:
      'Interface the HTTP transport binds to. Left unset it follows the API key: 0.0.0.0 once a key (or ' +
      'ALLOW_UNAUTHENTICATED) is configured, which is what a container or App Service needs, and 127.0.0.1 when ' +
      'neither is, so an unauthenticated server stays off the network. Setting it to a public interface without a ' +
      'key is refused at startup.',
    default: '0.0.0.0',
  },
  {
    path: 'server.shutdownTimeoutMs',
    env: 'SHUTDOWN_TIMEOUT_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Graceful shutdown deadline (ms)',
    description:
      'How long SIGTERM/SIGINT handling waits for in-flight work (bridge writes, database checkpoints) before the ' +
      'process exits anyway. Clamped to a minimum of 1000.',
    default: 5000,
  },
  {
    env: 'OPERATION_LOCK_HEARTBEAT_MS',
    section: 'server',
    // env-only: the lock holder reads this at acquire time in a process the
    // wizard never configures, so a JSON key would misrepresent when a change
    // takes effect.
    tier: 'env-only',
    type: 'int',
    label: 'Operation-lock heartbeat interval (ms)',
    description:
      'How often the holder of a long-running operation lock (build, DB sync) touches it so the stale-lock reaper ' +
      'can tell a live owner from an abandoned one. Lower it only if a reaper is killing locks that are still ' +
      'working; the reaper already refuses to age out a lock whose owner pid is alive.',
    default: 60000,
  },
  {
    path: 'server.debugLogging',
    env: 'DEBUG_LOGGING',
    section: 'server',
    tier: 'advanced',
    type: 'boolean',
    label: 'Verbose debug logging',
    description: 'Prints per-step diagnostics to stderr. Useful when a tool misbehaves; noisy otherwise.',
    default: false,
  },
  {
    path: 'server.logFile',
    env: 'LOG_FILE',
    section: 'server',
    tier: 'advanced',
    type: 'path',
    label: 'Mirror stderr to a log file',
    description:
      'Absolute path; the server appends everything it writes to stderr. The way to get logs out of an IDE that hides ' +
      'MCP subprocess output.',
  },
  {
    path: 'server.forceHttp',
    env: 'MCP_FORCE_HTTP',
    section: 'server',
    tier: 'advanced',
    type: 'boolean',
    label: 'Force HTTP transport',
    description:
      'The server picks stdio when its stdin is piped. Set this to keep HTTP anyway — e.g. when running under a ' +
      'process supervisor that pipes stdin.',
    default: false,
  },
  {
    path: 'server.toolTimeoutMs',
    env: 'MCP_TOOL_TIMEOUT_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Default tool timeout (ms)',
    description: 'Upper bound for a single tool call before the server returns a timeout error.',
    default: 120000,
  },
  {
    path: 'server.toolTimeoutFastMs',
    env: 'MCP_TOOL_TIMEOUT_FAST_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Fast-tool timeout (ms)',
    description: 'Timeout for lookups that should always be quick (minimum 5000).',
    default: 30000,
  },
  {
    path: 'server.toolTimeoutHeavyMs',
    env: 'MCP_TOOL_TIMEOUT_HEAVY_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Heavy-tool timeout (ms)',
    description: 'Timeout for builds, DB sync and test runs (minimum 60000). Raise it on slow VMs.',
    default: 600000,
  },
  {
    path: 'server.readPoolSize',
    env: 'READ_POOL_SIZE',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'SQLite read connections',
    description: 'Read connections to the index (clamped 1–8). One is right for the server: reads run one at a time, and the 128 MB page cache is split across the connections.',
    default: 1,
  },
  {
    path: 'server.operationLockTimeoutMs',
    env: 'OPERATION_LOCK_TIMEOUT_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Wait for a conflicting operation (ms)',
    description: 'How long a build/sync waits for another one to finish before failing.',
    default: 900000,
  },
  {
    path: 'server.operationLockPollMs',
    env: 'OPERATION_LOCK_POLL_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Lock poll interval (ms)',
    description: 'How often the waiting process re-checks the lock.',
    default: 250,
  },
  {
    path: 'server.operationLockStaleMs',
    env: 'OPERATION_LOCK_STALE_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Lock considered abandoned after (ms)',
    description: 'A lock older than this is treated as left behind by a crashed process and broken.',
    default: 1200000,
  },
  {
    path: 'server.slowCallLogMs',
    env: 'SLOW_CALL_LOG_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Log a tool call slower than (ms)',
    description:
      'Writes one line per tool call that exceeds this, with the tool name and a short argument digest. ' +
      'Aggregate metrics cannot say which specific call cost five minutes; this can. Set LOG_FILE to keep the lines.',
    default: 10000,
  },
  {
    path: 'server.slowCallHeartbeatMs',
    env: 'SLOW_CALL_HEARTBEAT_MS',
    section: 'server',
    tier: 'advanced',
    type: 'int',
    label: 'Say what a running call is doing every (ms)',
    description:
      'While a tool call is still running, print the phase it is in to stderr at this interval. ' +
      'The phase block in the reply is only ever read afterwards; a create that took 341 s and ' +
      'reported all of it as unmeasured left nothing to look at either way. 0 turns it off.',
    default: 30000,
  },
  {
    path: 'index.warmup',
    env: 'INDEX_WARMUP',
    section: 'index',
    tier: 'advanced',
    type: 'enum',
    label: 'Warm the hot indexes at startup',
    description:
      'Reads the indexes the request paths use into the OS file cache, on a worker thread, before ' +
      'the first question needs them. Measured on the reference environment: the first covering scan ' +
      'of the symbol-name index costs 83 s cold and 0.11 s warm, and the label join behind every ' +
      'label search 31 s cold. Turn it off where a second reader of the same file is not free.',
    default: 'on',
    choices: [
      { value: 'on', hint: 'warm in the background at startup (default)' },
      { value: 'off', hint: 'first query pays for the cold cache, as before' },
    ],
  },
  {
    path: 'index.warmupBudgetMs',
    env: 'INDEX_WARMUP_BUDGET_MS',
    section: 'index',
    tier: 'advanced',
    type: 'int',
    label: 'Stop starting warm-up steps after (ms)',
    description:
      'The warm-up stops beginning new steps once it has run this long; steps are ordered by what ' +
      'the request paths wait on longest, so the budget cuts the least useful ones first.',
    default: 600000,
  },

  // ── bridge ───────────────────────────────────────────────────────────────
  {
    path: 'bridge.readyTimeoutMs',
    env: 'BRIDGE_READY_TIMEOUT_MS',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Bridge startup timeout (ms)',
    description: 'Time allowed for the metadata provider to initialise. Raise it on large installations.',
    default: 30000,
  },
  {
    path: 'bridge.callTimeoutMs',
    env: 'BRIDGE_CALL_TIMEOUT_MS',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Bridge call timeout (ms)',
    description: 'Per-request timeout for a single bridge call. Big searches on slow VMs may need more.',
    default: 60000,
  },
  {
    path: 'bridge.maxRetries',
    env: 'BRIDGE_MAX_RETRIES',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Retries for read calls',
    description:
      'Read calls are retried after a health-checked restart of the child process. Writes are never retried — a ' +
      'timed-out write may already have been applied. 0 disables retries.',
    default: 2,
  },
  {
    path: 'bridge.healthcheckMs',
    env: 'BRIDGE_HEALTHCHECK_MS',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Idle ping interval (ms)',
    description: 'Proactively detects a wedged bridge while idle. 0 disables the ping.',
    default: 0,
  },
  {
    path: 'bridge.maxRestarts',
    env: 'BRIDGE_MAX_RESTARTS',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Max restarts per minute',
    description: 'Circuit breaker: after this many respawns within 60 s the server stops trying.',
    default: 3,
  },
  {
    path: 'bridge.platformCheckMs',
    env: 'BRIDGE_PLATFORM_CHECK_MS',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Platform check interval (ms)',
    description:
      'How often, at most, a bridge call checks whether the platform changed (a new XPP config, or a junction moved to a newer platform folder) and restarts the bridge on it. 0 = off.',
    default: 60000,
  },
  {
    path: 'bridge.exePath',
    env: 'D365FO_BRIDGE_EXE_PATH',
    section: 'bridge',
    tier: 'advanced',
    type: 'path',
    label: 'Bridge executable',
    description:
      'Absolute path to D365MetadataBridge.exe. Leave empty to auto-detect inside the installation — ' +
      'the setup wizard fills this in for an npm install, where the binary is built outside the package ' +
      'so that updating the package does not delete it.',
  },
  {
    path: 'bridge.logFile',
    env: 'D365FO_BRIDGE_LOG_FILE',
    section: 'bridge',
    tier: 'advanced',
    type: 'path',
    label: 'Bridge diagnostic log',
    description: 'Absolute path the C# bridge appends its own diagnostics to.',
  },
  {
    path: 'bridge.xrefDbServer',
    env: 'D365FO_XREF_DB_SERVER',
    section: 'bridge',
    tier: 'advanced',
    type: 'string',
    label: 'Cross-reference database server',
    description:
      'SQL Server holding the X++ cross-reference database that find_references reads through the bridge. ' +
      'Leave empty to use the XPP config (UDE), or localhost when only the database name is set. ' +
      'Takes precedence over the XPP config.',
  },
  {
    path: 'bridge.xrefDbName',
    env: 'D365FO_XREF_DB_NAME',
    section: 'bridge',
    tier: 'advanced',
    type: 'string',
    label: 'Cross-reference database name',
    description:
      'Name of the X++ cross-reference database — DYNAMICSXREFDB on a traditional VM, where no XPP config ' +
      'names it and find_references otherwise falls back to a name-based search. Leave empty to use the ' +
      'XPP config (UDE). Takes precedence over the XPP config.',
  },
  {
    path: 'bridge.fsScanTimeoutMs',
    env: 'D365FO_FS_SCAN_TIMEOUT_MS',
    section: 'bridge',
    tier: 'advanced',
    type: 'int',
    label: 'Filesystem fallback scan timeout (ms)',
    description:
      'Budget for the filesystem scan used when the bridge cannot answer an extension lookup (minimum 500).',
    default: 3000,
  },
  {
    path: 'bridge.disableFsFallback',
    env: 'D365FO_DISABLE_FS_FALLBACK',
    section: 'bridge',
    tier: 'advanced',
    type: 'boolean',
    label: 'Disable the filesystem fallback',
    description:
      'Makes extension lookups bridge-only. Turn on to diagnose stale-index issues — results get stricter, not faster.',
    default: false,
  },

  // ── behavior ─────────────────────────────────────────────────────────────
  {
    path: 'behavior.formPatternEnforce',
    env: 'FORM_PATTERN_ENFORCE',
    section: 'behavior',
    tier: 'advanced',
    type: 'boolean',
    label: 'Block form writes that break the pattern',
    description:
      'Structural form-pattern violations (unknown pattern, missing container, wrong control order) block the write. ' +
      'Disable to log them as warnings instead.',
    default: true,
  },
  {
    path: 'behavior.groundingEnforce',
    env: 'GROUNDING_ENFORCE',
    section: 'behavior',
    tier: 'advanced',
    type: 'boolean',
    label: 'Require grounding tokens for writes',
    description:
      'Write tools only accept a token issued by prepare(), proving the model actually inspected the real object ' +
      'before generating code. Strongly recommended for agent use; adds one extra call per write.',
    default: false,
  },

  // ── azure ────────────────────────────────────────────────────────────────
  {
    path: 'azure.blobContainer',
    env: 'BLOB_CONTAINER_NAME',
    section: 'azure',
    tier: 'advanced',
    type: 'string',
    label: 'Blob container with the index',
    description: 'Container the pre-built database is downloaded from at startup.',
    default: 'xpp-metadata',
  },
  {
    path: 'azure.blobDatabase',
    env: 'BLOB_DATABASE_NAME',
    section: 'azure',
    tier: 'advanced',
    type: 'string',
    label: 'Blob name of the database',
    description: 'Path of the database blob inside the container.',
    default: 'databases/xpp-metadata-latest.db',
  },

  // ── secrets (config/secrets.json) ────────────────────────────────────────
  {
    path: 'azure.storageConnectionString',
    env: 'AZURE_STORAGE_CONNECTION_STRING',
    section: 'azure',
    tier: 'secret',
    type: 'string',
    label: 'Azure storage connection string',
    description:
      'Used to download the shared index (Azure Portal → Storage Account → Access keys). Stored in config/secrets.json.',
  },
  {
    path: 'server.apiKey',
    env: 'API_KEY',
    section: 'server',
    tier: 'secret',
    type: 'string',
    label: 'API key required from HTTP clients',
    description:
      'Every HTTP request must present this key as X-Api-Key (or Authorization: Bearer). Required for any server ' +
      'reachable from the network — without it the listener serves your indexed X++ source to anyone who can reach ' +
      'the port, so with no key set the server binds 127.0.0.1 instead, and refuses to start if HOST asks for a ' +
      'public interface anyway. May be left empty only for a localhost-only development server. Generate with ' +
      '`openssl rand -hex 32`.',
  },
  {
    path: 'behavior.groundingSecret',
    env: 'GROUNDING_SECRET',
    section: 'behavior',
    tier: 'secret',
    type: 'string',
    label: 'Shared secret for portable grounding tokens',
    description:
      'Set the SAME random string on both halves of a hybrid deployment (and on every scaled-out App Service ' +
      'instance) so tokens issued by one process validate in another. Without it, tokens are memory-local.',
  },
  // ── sql ──────────────────────────────────────────────────────────────────
  ...SQL_SETTINGS,
  // ── trace ────────────────────────────────────────────────────────────────
  ...TRACE_SETTINGS,
  // ── tfvc ─────────────────────────────────────────────────────────────────
  ...TFVC_SETTINGS,
];

const BY_PATH = new Map(SETTINGS.flatMap(s => (s.path ? [[s.path, s] as const] : [])));
const BY_ENV = new Map(SETTINGS.map(s => [s.env, s]));

export function settingByPath(path: string): Setting | undefined {
  return BY_PATH.get(path);
}

export function settingByEnv(env: string): Setting | undefined {
  return BY_ENV.get(env);
}

export function settingsInSection(section: SectionId, tier?: SettingTier): Setting[] {
  return SETTINGS.filter(s => s.section === section && (tier === undefined || s.tier === tier));
}

/** Serialise a config value to the string form the runtime expects in process.env. */
export function serializeValue(setting: Setting, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  switch (setting.type) {
    case 'boolean':
      // A hand-edited `"enabled": "false"` is a non-empty string, so truthiness read it as
      // true — and switched on what the user had written off. Text reads as parseValue reads it.
      if (typeof value === 'string') return parseValue(setting, value) ? 'true' : 'false';
      return value ? 'true' : 'false';
    case 'int':
      return String(value);
    case 'list':
      return Array.isArray(value) ? value.join(',') : String(value);
    case 'pathList':
      return (Array.isArray(value) ? value.map(v => String(v).trim()).filter(Boolean).join(PATH_LIST_SEPARATOR) : String(value)) || null;
    default: {
      const s = String(value);
      return s.length > 0 ? s : null;
    }
  }
}

/** Parse a string (from a .env file or a prompt) into the typed config value. */
export function parseValue(setting: Setting, raw: string): unknown {
  const trimmed = raw.trim();
  switch (setting.type) {
    case 'boolean':
      return /^(true|1|yes|on)$/i.test(trimmed);
    case 'int': {
      const n = parseInt(trimmed, 10);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'list':
      return trimmed ? trimmed.split(',').map(s => s.trim()).filter(Boolean) : [];
    case 'pathList':
      return splitPathList(trimmed);
    default:
      return trimmed;
  }
}
