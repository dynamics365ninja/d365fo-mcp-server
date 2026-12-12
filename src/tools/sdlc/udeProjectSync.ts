/**
 * The incremental database sync of a UDE deployment, scoped to a project the way Visual Studio
 * scopes it.
 *
 * On UDE there is no local database: the environment syncs as part of the deployment. Visual
 * Studio, building a project with "Deploy changes to online environment" and "Synchronize
 * database on build" both on (`DeployOnline` and `DBSyncInBuild` in the `.rnrproj`), sends a Dev
 * package with an `Incremental` sync whose argument lists the project's syncable objects. Objects
 * of the model that are not in the project are deployed as code but not synced. That takes minutes
 * where a full sync of the whole database takes about 20.
 *
 * The lists mirror Visual Studio's own (SyncEngineWrapper.GetDBSyncArtifacts and
 * IncrementalDBSyncParameters in the Dynamics 365 tools for Visual Studio):
 *   - Tables: tables, views and data entities, plus the base of each view or data entity
 *     extension, plus the inheritance root of a table that supports inheritance;
 *   - TableExtensions: table extensions, by their full name (`CustTable.ContosoExt`);
 *   - Views and ViewExtensions: always empty (views go in Tables);
 *   - the security, menu item, form, report, KPI and aggregate data entity lists by name.
 * EDTs, enums, form extensions and everything else are not listed, as in Visual Studio.
 */
import { readFile } from 'fs/promises';

/** The `.rnrproj` settings that make Visual Studio deploy and sync on build. */
export interface ProjectDeploySettings {
  deployOnline: boolean;
  dbSyncInBuild: boolean;
}

/** The argument of an `Incremental` sync, in the shape and key order the environment records. */
export interface IncrementalSyncLists {
  Tables: string[];
  TableExtensions: string[];
  Views: string[];
  ViewExtensions: string[];
  Kpis: string[];
  Ades: string[];
  SecurityRoles: string[];
  SecurityRoleExtensions: string[];
  SecurityDuties: string[];
  SecurityDutyExtensions: string[];
  SecurityPrivileges: string[];
  SecurityPolicies: string[];
  DisplayMenuItems: string[];
  ActionMenuItems: string[];
  OutputMenuItems: string[];
  Forms: string[];
  Reports: string[];
}

type ListName = keyof IncrementalSyncLists;

/** AOT folder of a project item → the list it goes in, and whether its name is reduced to the base. */
const FOLDER_LISTS: ReadonlyMap<string, { list: ListName; base?: true }> = new Map([
  ['axtable', { list: 'Tables' }],
  ['axview', { list: 'Tables' }],
  ['axdataentityview', { list: 'Tables' }],
  ['axviewextension', { list: 'Tables', base: true }],
  ['axdataentityviewextension', { list: 'Tables', base: true }],
  ['axtableextension', { list: 'TableExtensions' }],
  ['axkpi', { list: 'Kpis' }],
  ['axaggregatedataentity', { list: 'Ades' }],
  ['axsecurityrole', { list: 'SecurityRoles' }],
  ['axsecurityroleextension', { list: 'SecurityRoleExtensions' }],
  ['axsecurityduty', { list: 'SecurityDuties' }],
  ['axsecuritydutyextension', { list: 'SecurityDutyExtensions' }],
  ['axsecurityprivilege', { list: 'SecurityPrivileges' }],
  ['axsecuritypolicy', { list: 'SecurityPolicies' }],
  ['axmenuitemdisplay', { list: 'DisplayMenuItems' }],
  ['axmenuitemaction', { list: 'ActionMenuItems' }],
  ['axmenuitemoutput', { list: 'OutputMenuItems' }],
  ['axform', { list: 'Forms' }],
  ['axreport', { list: 'Reports' }],
]);

export function emptySyncLists(): IncrementalSyncLists {
  return {
    Tables: [], TableExtensions: [], Views: [], ViewExtensions: [], Kpis: [], Ades: [],
    SecurityRoles: [], SecurityRoleExtensions: [], SecurityDuties: [], SecurityDutyExtensions: [],
    SecurityPrivileges: [], SecurityPolicies: [], DisplayMenuItems: [], ActionMenuItems: [],
    OutputMenuItems: [], Forms: [], Reports: [],
  };
}

const decode = (text: string) => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** All values of one element, e.g. every `<DeployOnline>` of every PropertyGroup. */
function elementValues(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, 'gi'))].map(m => decode(m[1]));
}

/**
 * Whether the project deploys and syncs on build. A setting counts as on only when every
 * occurrence of it is `True`: Visual Studio keeps `DBSyncInBuild` per build configuration, and a
 * project that turns it off in any configuration keeps the server's earlier behaviour.
 */
export function readProjectDeploySettings(rnrprojXml: string): ProjectDeploySettings {
  const on = (name: string) => {
    const values = elementValues(rnrprojXml, name);
    return values.length > 0 && values.every(v => v.toLowerCase() === 'true');
  };
  return { deployOnline: on('DeployOnline'), dbSyncInBuild: on('DBSyncInBuild') };
}

/** The `<Model>` the project belongs to, if it names one. */
export function projectModel(rnrprojXml: string): string | undefined {
  return elementValues(rnrprojXml, 'Model')[0] || undefined;
}

/** The project's syncable items, sorted into Visual Studio's lists. Inheritance roots are not added here. */
export function projectSyncLists(rnrprojXml: string): IncrementalSyncLists {
  const lists = emptySyncLists();
  const seen = new Map<ListName, Set<string>>();
  for (const match of rnrprojXml.matchAll(/<Content\s+Include="([^"]*)"/gi)) {
    const include = decode(match[1]);
    const parts = include.split(/[\\/]/);
    if (parts.length !== 2 || !parts[1]) continue;
    const target = FOLDER_LISTS.get(parts[0].toLowerCase());
    if (!target) continue;
    const name = target.base ? parts[1].split('.')[0] : parts[1];
    if (!name) continue;
    const names = seen.get(target.list) ?? new Set<string>();
    seen.set(target.list, names);
    if (names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    lists[target.list].push(name);
  }
  return lists;
}

/** The table a table extends, when it supports inheritance; undefined otherwise. */
export function inheritanceParent(tableXml: string): string | undefined {
  // Table-level properties come before the field list; a field never has <Extends>.
  const head = tableXml.split(/<Fields[\s>]/i)[0];
  if (!/<SupportInheritance>\s*Yes\s*<\/SupportInheritance>/i.test(head)) return undefined;
  return elementValues(head, 'Extends')[0] || undefined;
}

/**
 * Adds the inheritance root of each project table that supports inheritance, as Visual Studio
 * does (SyncEngineWrapper.AddBaseTableForScsc): the root holds the rows of every derived table.
 * `readTable` returns a table's XML, or undefined when it cannot be found; a chain that cannot be
 * followed to its end adds nothing.
 */
export async function addInheritanceRoots(
  lists: IncrementalSyncLists,
  projectTables: readonly string[],
  readTable: (name: string) => Promise<string | undefined>,
): Promise<string[]> {
  const added: string[] = [];
  const has = (name: string) => lists.Tables.some(t => t.toLowerCase() === name.toLowerCase());
  for (const table of projectTables) {
    let current = table;
    let root: string | undefined;
    const visited = new Set<string>([current.toLowerCase()]);
    for (let hop = 0; hop < 32; hop++) {
      const xml = await readTable(current);
      if (xml === undefined) {
        root = undefined;
        break;
      }
      const parent = inheritanceParent(xml);
      if (!parent) {
        root = current;
        break;
      }
      if (visited.has(parent.toLowerCase())) {
        root = undefined;
        break;
      }
      visited.add(parent.toLowerCase());
      current = parent;
    }
    if (root && root.toLowerCase() !== table.toLowerCase() && !has(root)) {
      lists.Tables.push(root);
      added.push(root);
    }
  }
  return added;
}

/** Every name in the lists, for counting and for the reply. */
export function syncListEntries(lists: IncrementalSyncLists): Array<{ list: ListName; name: string }> {
  return (Object.keys(lists) as ListName[]).flatMap(list => lists[list].map(name => ({ list, name })));
}

/** The JSON the environment receives as `DBSync.Arguments`. */
export function incrementalSyncArgument(lists: IncrementalSyncLists): string {
  return JSON.stringify(lists);
}

/** The lists for the reply: `Tables: A, B; TableExtensions: C`, empty lists left out. */
export function describeSyncLists(lists: IncrementalSyncLists): string {
  return (Object.keys(lists) as ListName[])
    .filter(list => lists[list].length > 0)
    .map(list => `${list}: ${lists[list].join(', ')}`)
    .join('; ');
}

/** What a project-scoped deployment syncs. */
export interface ProjectSyncScope {
  /** The project file's name without extension, for the reply. */
  project: string;
  lists: IncrementalSyncLists;
  /** Inheritance roots added to Tables. */
  addedRoots: string[];
}

/**
 * The project-scoped sync for deploying `modelName`, or undefined when the project does not ask
 * for one: no project, an unreadable one, one of another model, or `DeployOnline` and
 * `DBSyncInBuild` not both `True`. Undefined keeps the deployment's earlier behaviour.
 */
export async function projectSyncScope(
  projectPath: string | null | undefined,
  modelName: string,
  readTable: (name: string) => Promise<string | undefined>,
): Promise<ProjectSyncScope | undefined> {
  if (!projectPath) return undefined;
  let xml: string;
  try {
    xml = await readFile(projectPath, 'utf-8');
  } catch {
    return undefined;
  }
  const settings = readProjectDeploySettings(xml);
  if (!settings.deployOnline || !settings.dbSyncInBuild) return undefined;
  const model = projectModel(xml);
  if (!model || model.toLowerCase() !== modelName.toLowerCase()) return undefined;
  const lists = projectSyncLists(xml);
  const projectTables = [...xml.matchAll(/<Content\s+Include="AxTable[\\/]([^"\\/]+)"/gi)].map(m => decode(m[1]));
  const addedRoots = await addInheritanceRoots(lists, projectTables, readTable);
  // Split on both separators: a Windows path is not split by path.basename off Windows.
  const fileName = projectPath.split(/[\\/]/).pop() ?? projectPath;
  return { project: fileName.replace(/\.rnrproj$/i, ''), lists, addedRoots };
}
