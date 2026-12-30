/**
 * `verify_d365fo_project` objects: ["git:<ref>"] — is the change set wired up?
 *
 * Before a pull request, four questions are asked about every object changed since a ref,
 * and each used to take its own tool call (or a script): is it in one project of the model,
 * does a new entry point reach a privilege, a duty and a role, does every label id it uses
 * exist, and does the next deploy need a database sync. This answers all four in one table.
 *
 * The git diff is the one run_bp_check uses (bpChangedSince.ts). Security is read from the
 * model's own security files on disk AND the index: the privilege granting a new menu item
 * is usually new as well, and may not be indexed yet, while the duty or role it joins is
 * often a standard one only the index knows.
 *
 * Entry points: a menu item, a menu item extension (through the item it extends), each
 * operation of a service, and a public data entity (OData), which a privilege grants
 * through its DataEntityPermissions. Service operations and entity permissions are read
 * from disk only: the index keeps neither the service of an operation nor entity grants.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { changedFilesSince, modelObjectFiles } from './bpChangedSince.js';
import { SCHEMA_TYPES } from './udeSyncScope.js';
import { resolveMembership, projectDisplayName } from '../../workspace/projectMembership.js';
import { securityChainFromIndex } from '../readers/securityCoverageInfo.js';
import { discoverLabelFiles, parseLabelFile } from '../../metadata/labelParser.js';

const MENU_ITEM_FOLDERS = new Set(['axmenuitemdisplay', 'axmenuitemaction', 'axmenuitemoutput']);
const MENU_ITEM_EXTENSION_FOLDERS = new Set([...MENU_ITEM_FOLDERS].map(f => `${f}extension`));
const SCHEMA_FOLDERS = new Set(SCHEMA_TYPES.map(t => t.toLowerCase()));
const LABEL_REF = /(?<![\w@.])@([A-Za-z]\w*):(\w+)/g;
/** Legacy `@SYS12345`: the 27 AX-era files of the standard packages, ids of 2-4 letters and digits. */
const LEGACY_LABEL_REF = /(?<![\w@.:])@([A-Za-z]{2,4})(\d+)(?![\w:])/g;

export interface WiringInput {
  ref: string;
  modelName: string;
  /** Directories to look for the git work tree in, first hit wins. */
  gitCandidates: Array<string | null | undefined>;
  activeProjectPath?: string;
  siblingProjectPaths: string[];
  /** Symbol index read handle, or undefined when there is none. */
  db?: any;
  /** symbolIndex.getLabelById, for label files of other models. */
  getLabelById?: (ref: string) => unknown[];
  /** symbolIndex.hasLabelFileId: is any label of this file indexed? */
  hasLabelFileId?: (labelFileId: string) => boolean;
}

/** Security references read from the model's own files: lowercased name → names. */
interface DiskSecurity {
  /** Menu item name, or `<Service>.<operation>` for a service operation. */
  privilegesByEntryPoint: Map<string, Set<string>>;
  privilegesByEntity: Map<string, Set<string>>;
  dutiesByPrivilege: Map<string, Set<string>>;
  rolesByDuty: Map<string, Set<string>>;
  rolesByPrivilege: Map<string, Set<string>>;
}

const add = (m: Map<string, Set<string>>, key: string, value: string) => {
  const k = key.toLowerCase();
  if (!m.has(k)) m.set(k, new Set());
  m.get(k)!.add(value);
};

/** `<Name>` of every `<tag>` block in the XML. */
function referencedNames(xml: string, tag: string, field = 'Name'): string[] {
  const names: string[] = [];
  for (const block of xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))) {
    const m = new RegExp(`<${field}>([^<]+)</${field}>`).exec(block[1])
      ?? /<Name>([^<]+)<\/Name>/.exec(block[1]);
    if (m) names.push(m[1].trim());
  }
  return names;
}

async function readFolder(modelDir: string, folder: string): Promise<Array<{ name: string; xml: string }>> {
  let files: string[];
  try {
    files = await fs.readdir(path.join(modelDir, folder));
  } catch {
    return [];
  }
  const out: Array<{ name: string; xml: string }> = [];
  for (const f of files) {
    if (!f.toLowerCase().endsWith('.xml')) continue;
    try {
      out.push({ name: f.slice(0, -4), xml: await fs.readFile(path.join(modelDir, folder, f), 'utf-8') });
    } catch { /* removed while reading */ }
  }
  return out;
}

async function readDiskSecurity(modelDir: string): Promise<DiskSecurity> {
  const sec: DiskSecurity = {
    privilegesByEntryPoint: new Map(), privilegesByEntity: new Map(), dutiesByPrivilege: new Map(),
    rolesByDuty: new Map(), rolesByPrivilege: new Map(),
  };
  // An extension `<Target>.<Suffix>` adds to its target.
  const target = (name: string) => name.split('.')[0];
  for (const { name, xml } of await readFolder(modelDir, 'AxSecurityPrivilege')) {
    for (const block of xml.matchAll(/<AxSecurityEntryPointReference>([\s\S]*?)<\/AxSecurityEntryPointReference>/g)) {
      const field = (f: string) => new RegExp(`<${f}>([^<]+)</${f}>`).exec(block[1])?.[1].trim();
      const object = field('ObjectName') ?? field('Name');
      if (!object) continue;
      const operation = field('ObjectType') === 'ServiceOperation' ? field('ObjectChildName') ?? field('Name') : undefined;
      add(sec.privilegesByEntryPoint, operation ? `${object}.${operation}` : object, name);
    }
    for (const entity of referencedNames(xml, 'AxSecurityDataEntityPermission')) add(sec.privilegesByEntity, entity, name);
  }
  for (const folder of ['AxSecurityDuty', 'AxSecurityDutyExtension']) {
    for (const { name, xml } of await readFolder(modelDir, folder)) {
      for (const p of referencedNames(xml, 'AxSecurityPrivilegeReference')) add(sec.dutiesByPrivilege, p, target(name));
    }
  }
  for (const folder of ['AxSecurityRole', 'AxSecurityRoleExtension']) {
    for (const { name, xml } of await readFolder(modelDir, folder)) {
      for (const d of referencedNames(xml, 'AxSecurityDutyReference')) add(sec.rolesByDuty, d, target(name));
      for (const p of referencedNames(xml, 'AxSecurityPrivilegeReference')) add(sec.rolesByPrivilege, p, target(name));
    }
  }
  return sec;
}

/** Label ids per label file of the model, read from its .label.txt files. */
async function readModelLabels(modelDir: string): Promise<Map<string, Set<string>>> {
  const byFile = new Map<string, Set<string>>();
  // Every language: an id that exists only in one the index skips is not missing.
  for (const lf of await discoverLabelFiles(modelDir, { allLanguages: true })) {
    const ids = byFile.get(lf.labelFileId.toLowerCase()) ?? new Set<string>();
    byFile.set(lf.labelFileId.toLowerCase(), ids);
    try {
      const content = await fs.readFile(lf.filePath, 'utf-8');
      for (const l of parseLabelFile(content, lf.labelFileId, '', lf.language, lf.filePath)) ids.add(l.labelId.toLowerCase());
    } catch { /* unreadable label file: its ids stay unknown */ }
  }
  return byFile;
}

export type Verdict = { ok: boolean; warn?: boolean; text: string };

export async function checkChangeSetWiring(input: WiringInput): Promise<{ text: string; isError?: boolean }> {
  const { ref, modelName } = input;
  const found = await changedFilesSince(ref, input.gitCandidates, { deleted: true });
  if ('error' in found) return { text: `❌ Cannot check "git:${ref}": ${found.error}`, isError: true };

  const changed = modelObjectFiles(found.files, modelName);
  // A deleted table, view, entity, EDT or enum drops schema too: the next deploy needs a sync.
  const deletedSchema = modelObjectFiles(found.deleted ?? [], modelName)
    .filter(c => SCHEMA_FOLDERS.has(c.axFolder.toLowerCase())).map(c => `${c.name} (deleted)`);
  if (changed.length === 0 && deletedSchema.length === 0) {
    return { text: `✅ Nothing to check: no object of ${modelName} differs from ${ref}.` };
  }
  const modelDir = changed.length > 0 ? path.dirname(path.dirname(changed[0].file)) : '';

  // Entry points per changed object. An object with none gets '–' in the security column.
  const entryPoints = await entryPointsOf(changed);
  const security = entryPoints.size > 0 ? await securityVerdicts([...entryPoints.values()], modelDir, input.db) : undefined;
  const modelLabels = modelDir ? await readModelLabels(modelDir) : new Map<string, Set<string>>();
  const projectsKnown = !!input.activeProjectPath || input.siblingProjectPaths.length > 0;

  let errors = 0;
  let warnings = 0;
  const count = (v: Verdict) => { if (!v.ok) { if (v.warn) warnings++; else errors++; } return v.text; };

  const rows: string[] = [];
  for (const c of changed) {
    // Project membership: one project of the model owns each object.
    let projectCell = '–';
    if (projectsKnown) {
      const m = await resolveMembership(c.axFolder, c.name, input.activeProjectPath, input.siblingProjectPaths);
      projectCell = count(
        m.status === 'unknown' ? { ok: true, text: '–' }
        : m.owners.length === 0 ? { ok: false, text: '❌ in no project' }
        : m.owners.length === 1 ? { ok: true, text: `✅ ${projectDisplayName(m.owners[0])}` }
        : { ok: false, warn: true, text: `⚠️ in ${m.owners.length}: ${m.owners.map(projectDisplayName).join(', ')}` },
      );
    }

    const ep = entryPoints.get(c.file);
    const securityCell = ep && security ? count(security(ep)) : '–';

    let labelCell = '–';
    let xml = '';
    try { xml = await fs.readFile(c.file, 'utf-8'); } catch { /* deleted after the diff */ }
    const refs = [...new Set([...xml.matchAll(LABEL_REF)].map(m => `@${m[1]}:${m[2]}`))];
    const legacyRefs = [...new Set([...xml.matchAll(LEGACY_LABEL_REF)].map(m => `@${m[1].toUpperCase()}${m[2]}`))];
    if (refs.length + legacyRefs.length > 0) {
      const missing: string[] = [];
      const unindexed: string[] = [];
      for (const r of refs) {
        const [fileId, id] = r.slice(1).split(':');
        const own = modelLabels.get(fileId.toLowerCase());
        if (own) {
          if (!own.has(id.toLowerCase())) missing.push(r);
        } else if (input.getLabelById) {
          try { if (input.getLabelById(r).length === 0) unindexed.push(r); } catch { /* no label index */ }
        }
      }
      // A legacy id is only in the index (standard packages). Missing from a file the index
      // holds is missing; a file the index does not hold at all (labels not indexed) is unknown.
      for (const r of legacyRefs) {
        if (!input.getLabelById) break;
        try {
          if (input.getLabelById(r).length > 0) continue;
          const fileId = /^@([A-Z]+)/.exec(r)![1];
          if (input.hasLabelFileId?.(fileId)) missing.push(r); else unindexed.push(r);
        } catch { /* no label index */ }
      }
      labelCell = count(
        missing.length > 0 ? { ok: false, text: `❌ missing ${missing.join(', ')}` }
        : unindexed.length > 0 ? { ok: false, warn: true, text: `⚠️ not in the label index: ${unindexed.join(', ')}` }
        : { ok: true, text: `✅ ${refs.length + legacyRefs.length}` },
      );
    }

    rows.push(`| ${c.name} | ${c.axFolder} | ${projectCell} | ${securityCell} | ${labelCell} |`);
  }

  const schema = [...changed.filter(c => SCHEMA_FOLDERS.has(c.axFolder.toLowerCase())).map(c => c.name), ...deletedSchema];
  const lines = [
    `## Wiring — ${changed.length} object(s) of ${modelName} changed since ${ref}`,
    '',
    '| Object | Folder | Project | Security (entry points) | Labels |',
    '|--------|--------|---------|-------------------------|--------|',
    ...rows,
    '',
    schema.length > 0
      ? `- Database sync: needed on the next deploy (schema changed: ${schema.slice(0, 5).join(', ')}` +
        `${schema.length > 5 ? `, +${schema.length - 5} more` : ''}).`
      : '- Database sync: not needed (no table, view, data entity, EDT or enum changed or deleted).',
    errors + warnings === 0 ? '- ✅ Everything above is wired.' : `- ❌ ${errors} problem(s), ⚠️ ${warnings} warning(s).`,
    ...(projectsKnown ? [] : ['- ⚠️ No project of this model is known, so project membership was not checked. Pass projectPath.']),
  ];
  return { text: lines.join('\n') };
}

/**
 * The entry points of changed objects, keyed by file: a menu item (or the item a menu item
 * extension extends), each operation of a service, a public data entity. Objects with none
 * are left out.
 */
export async function entryPointsOf(changed: Array<{ axFolder: string; name: string; file: string }>): Promise<Map<string, EntryPoints>> {
  const entryPoints = new Map<string, EntryPoints>();
  for (const c of changed) {
    const folder = c.axFolder.toLowerCase();
    if (MENU_ITEM_FOLDERS.has(folder)) entryPoints.set(c.file, { menuItems: [c.name] });
    // `<Item>.<Suffix>`: the privileges of the item it extends grant it.
    else if (MENU_ITEM_EXTENSION_FOLDERS.has(folder)) entryPoints.set(c.file, { menuItems: [c.name.split('.')[0]] });
    else if (folder === 'axservice' || folder === 'axdataentityview') {
      let xml = '';
      try { xml = await fs.readFile(c.file, 'utf-8'); } catch { /* deleted after the diff */ }
      if (folder === 'axservice') {
        const ops = referencedNames(xml, 'AxServiceOperation');
        if (ops.length > 0) entryPoints.set(c.file, { menuItems: [], operations: ops.map(o => `${c.name}.${o}`) });
      } else if (/<IsPublic>Yes<\/IsPublic>/i.test(xml)) {
        entryPoints.set(c.file, { menuItems: [], entity: c.name });
      }
    }
  }
  return entryPoints;
}

export interface EntryPoints {
  /** Menu items, followed through the disk and the index. */
  menuItems: string[];
  /** `<Service>.<operation>`, each granted on its own (disk only). */
  operations?: string[];
  /** A public data entity, granted through DataEntityPermissions (disk only). */
  entity?: string;
}

/** The security cell of an object's entry points: a full chain, or where it stops. */
export async function securityVerdicts(all: EntryPoints[], modelDir: string, db: any): Promise<(ep: EntryPoints) => Verdict> {
  const disk = await readDiskSecurity(modelDir);
  const menuItems = [...new Set(all.flatMap(e => e.menuItems))];
  const privilegesOf = (e: EntryPoints) => [
    ...e.menuItems.flatMap(m => [...(disk.privilegesByEntryPoint.get(m.toLowerCase()) ?? [])]),
    ...(e.operations ?? []).flatMap(o => [...(disk.privilegesByEntryPoint.get(o.toLowerCase()) ?? [])]),
    ...(e.entity ? [...(disk.privilegesByEntity.get(e.entity.toLowerCase()) ?? [])] : []),
  ];
  const diskPrivileges = [...new Set(all.flatMap(privilegesOf))];
  const diskDuties = [...new Set(diskPrivileges.flatMap(p => [...(disk.dutiesByPrivilege.get(p.toLowerCase()) ?? [])]))];

  // Index rows, keyed lowercased like the disk ones.
  const idxPriv = new Map<string, Set<string>>();
  const idxDuty = new Map<string, Set<string>>();
  const idxRole = new Map<string, Set<string>>();
  const idxDirectRole = new Map<string, Set<string>>();
  if (db) {
    try {
      const chain = securityChainFromIndex(db, menuItems, { privileges: diskPrivileges, duties: diskDuties });
      for (const [ep, rows] of chain.privilegesByEntryPoint) for (const r of rows) add(idxPriv, ep, r.privilege_name);
      for (const [p, ds] of chain.dutiesByPrivilege) for (const d of ds) add(idxDuty, p, d.name);
      for (const [d, rs] of chain.rolesByDuty) for (const r of rs) add(idxRole, d, r.name);
      for (const [p, rs] of chain.rolesByPrivilege) for (const r of rs) add(idxDirectRole, p, r.name);
    } catch { /* security tables missing in an old index: disk only */ }
  }
  const union = (a: Map<string, Set<string>>, b: Map<string, Set<string>>, key: string) =>
    [...new Set([...(a.get(key.toLowerCase()) ?? []), ...(b.get(key.toLowerCase()) ?? [])])];

  const chainVerdict = (privileges: string[]): Verdict => {
    let verdict: Verdict = { ok: false, text: '❌ in no privilege' };
    for (const p of privileges) {
      const direct = union(disk.rolesByPrivilege, idxDirectRole, p);
      if (direct.length > 0) return { ok: true, text: `✅ ${p} → ${direct[0]}` };
      const duties = union(disk.dutiesByPrivilege, idxDuty, p);
      const withRole = duties.find(d => union(disk.rolesByDuty, idxRole, d).length > 0);
      if (withRole) return { ok: true, text: `✅ ${p} → ${withRole} → ${union(disk.rolesByDuty, idxRole, withRole)[0]}` };
      if (duties.length > 0) verdict = { ok: false, text: `❌ duty ${duties[0]} (via ${p}) in no role` };
      else if (verdict.text === '❌ in no privilege') verdict = { ok: false, text: `❌ privilege ${p} in no duty or role` };
    }
    return verdict;
  };

  return (e: EntryPoints) => {
    if (e.operations) {
      // Every operation needs its own grant: report the first one that does not reach a role.
      const verdicts = e.operations.map(o => ({ op: o.split('.').pop()!, v: chainVerdict(privilegesOf({ menuItems: [], operations: [o] })) }));
      const bad = verdicts.find(x => !x.v.ok);
      if (bad) return { ok: false, text: bad.v.text.replace(/^❌ /, `❌ operation ${bad.op}: `) };
      return { ok: true, text: `✅ ${verdicts.length} operation(s), ${verdicts[0].op}: ${verdicts[0].v.text.replace(/^✅ /, '')}` };
    }
    return chainVerdict([...new Set([
      ...privilegesOf(e),
      ...e.menuItems.flatMap(m => [...(idxPriv.get(m.toLowerCase()) ?? [])]),
    ])]);
  };
}
