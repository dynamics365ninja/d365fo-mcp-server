/**
 * d365fo_file(action="modify", operation="move-object") — move an object of a
 * model this workspace develops into another custom model.
 *
 * By hand that is: copy the file into the other model's Ax* folder, delete the
 * original, fix the project entries, and then find out from the build which
 * model can no longer see the object (or which types the object can no longer
 * see). The build only says so one error at a time, after a full compile. This
 * is one call, a dry run by default, and it checks the references first:
 *
 *   • the object is read for the names it uses. A name that is an object of a
 *     custom package the target model does not reference (directly or through
 *     what it references, the way the compiler resolves it) would not compile
 *     in the target. The same goes for a label file (`@File:Id`) of such a
 *     package;
 *   • every custom model that could see the object before (its package
 *     references the source package) is scanned for files that name it. If the
 *     target package is not among that model's references, that code would stop
 *     compiling. Adding the reference may close a cycle, and the reply says when;
 *   • within one package nothing of that applies: the models of a package
 *     compile together.
 *
 * Both checks read the files on disk, like rename-object: the symbol index and
 * the xref lag the files. Microsoft packages are not scanned for names (they are
 * too large to read on every call); the reply lists the Microsoft packages the
 * source model references and the target does not, which is where such a type
 * would come from.
 *
 * Refused: a source or target that is a Microsoft model, a model the workspace
 * does not develop (the cross-model guard, on both sides), a target that already
 * holds an object of that name, a resource or skill (their content files would stay
 * behind), and any move whose checks found a problem.
 * Nothing is moved until every check passes.
 */

import * as fs from 'fs/promises';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager, extractModelFromFilePath } from '../../utils/configManager.js';
import { isStandardModel } from '../../utils/modelClassifier.js';
import { additionalMetadataRoots, readOnlyPathRefusal } from '../../utils/additionalMetadataPaths.js';
import { assertWritePathAllowed } from '../../utils/pathContainment.js';
import { findD365FileOnDisk } from '../../utils/objectFileLookup.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { crossModelWriteRefusal } from '../../utils/crossModelWriteGuard.js';
import { ProjectFileManager } from '../../workspace/projectFile.js';
import { axFolderForObjectType, hasAxFolder, resolveMembership, projectDisplayName } from '../../workspace/projectMembership.js';
import { resolveAnchorModel } from './writeAnchorGuard.js';
import { upsertWrittenFileIntoIndex } from './inlineIndexUpsert.js';
import { removeCompilerMetadataFor } from '../sdlc/compilerMetadataPrune.js';
import { forgetCreatedArtifact, lookupCreatedArtifact, recordCreatedArtifact } from '../../workspace/createdArtifactLedger.js';
import { bridgeRefreshProvider } from '../../bridge/index.js';
import { blankCommentsAndStrings } from '../../metadata/xppDeclaration.js';
import {
  findModel, isMicrosoftModel, scanDescriptors, type ModelEntry, type ModelInventory,
} from '../../metadata/modelInventory.js';

type Result = { content: Array<{ type: string; text: string }>; isError?: boolean };

const fail = (text: string): Result => ({ content: [{ type: 'text', text }], isError: true });
const eq = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const lc = (s: string) => s.toLowerCase();

/** The packages a package sees: itself and everything its models reference, transitively. Lower-cased. */
export function packageClosure(inventory: ModelInventory, packageName: string): Set<string> {
  const seen = new Set<string>();
  const queue = [lc(packageName)];
  while (queue.length) {
    const pkg = queue.shift()!;
    if (seen.has(pkg)) continue;
    seen.add(pkg);
    for (const m of inventory.models) {
      if (lc(m.packageName) !== pkg) continue;
      for (const r of m.moduleReferences) if (!seen.has(lc(r))) queue.push(lc(r));
    }
  }
  return seen;
}

/**
 * The names an AOT file uses, lower-cased: identifiers in its metadata and X++,
 * without its own and its children's <Name> values, members (`x.Name`, `x::Name`),
 * label ids (`@File:Id`), strings and comments.
 */
export function namesUsedIn(xml: string): Set<string> {
  const code = xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_m, body: string) => ` ${blankCommentsAndStrings(body)} `);
  const stripped = code.replace(/<Name>[^<]*<\/Name>/g, ' ').replace(/<[^>]*>/g, ' ');
  const out = new Set<string>();
  for (const m of stripped.matchAll(/(?<![A-Za-z0-9_.:@])[A-Za-z_][A-Za-z0-9_]*/g)) out.add(lc(m[0]));
  return out;
}

/** Label files a file names in `@File:Id` label references, as written. */
export function labelFilesUsedIn(xml: string): Set<string> {
  const out = new Set<string>();
  for (const m of xml.matchAll(/@([A-Za-z_][A-Za-z0-9_]*):[A-Za-z0-9_]/g)) out.add(m[1]);
  return out;
}

/** Ax* folder → object names in a model folder (extensions included, `Name.Suffix`). */
async function objectsOf(modelFolder: string): Promise<Array<{ folder: string; name: string; file: string }>> {
  const out: Array<{ folder: string; name: string; file: string }> = [];
  let folders: string[];
  try { folders = await fs.readdir(modelFolder); } catch { return out; }
  for (const folder of folders) {
    if (!/^Ax/i.test(folder) || eq(folder, 'AxLabelFile')) continue;
    let files: string[];
    try { files = await fs.readdir(path.join(modelFolder, folder)); } catch { continue; }
    for (const f of files) {
      if (lc(f).endsWith('.xml')) out.push({ folder, name: f.slice(0, -4), file: path.join(modelFolder, folder, f) });
    }
  }
  return out;
}

/** Label file ids a model defines: AxLabelFile/<Id>_<language>.xml. */
async function labelFilesOf(modelFolder: string): Promise<string[]> {
  let files: string[];
  try { files = await fs.readdir(path.join(modelFolder, 'AxLabelFile')); } catch { return []; }
  return files.map(f => /^(.+)_[A-Za-z]{2,3}(-[A-Za-z0-9]+)*\.xml$/.exec(f)?.[1]).filter((s): s is string => !!s);
}

/** Does this file name the object: a use in its code or metadata, or an extension of it? */
function mentions(file: string, xml: string, nameLower: string): boolean {
  const base = lc(path.basename(file, '.xml'));
  if (base.startsWith(`${nameLower}.`)) return true;
  return namesUsedIn(xml).has(nameLower);
}

export interface MovePlanInput {
  inventory: ModelInventory;
  source: ModelEntry;
  target: ModelEntry;
  objectName: string;
  axFolder: string;
  /** The object's own file content. */
  xml: string;
}

export interface MovePlan {
  /** Why the move cannot go ahead; empty when it can. */
  blocking: string[];
  /** What to look at, without stopping the move. */
  notes: string[];
  /** Files in other models that name the object and still see it after the move. */
  users: number;
}

const list = (items: string[], cap = 8) =>
  items.slice(0, cap).join(', ') + (items.length > cap ? ` and ${items.length - cap} more` : '');

/** Check a move against the references of every custom model on disk. Reads files, writes nothing. */
export async function planMove(input: MovePlanInput): Promise<MovePlan> {
  const { inventory, source, target, objectName, axFolder, xml } = input;
  const blocking: string[] = [];
  const notes: string[] = [];
  const nameLower = lc(objectName);
  const customModels = inventory.models.filter(m => !isMicrosoftModel(m));

  // An object of that name already in the target package (any of its models) is a clash. The
  // source model is skipped: when it shares the target's package, the file found there is the
  // object being moved.
  for (const m of customModels.filter(m => eq(m.packageName, target.packageName) && !eq(m.name, source.name))) {
    const clash = path.join(m.modelFolder, axFolder, `${objectName}.xml`);
    if (await fs.access(clash).then(() => true, () => false)) {
      blocking.push(`model ${m.name} already holds ${axFolder}\\${objectName} (${clash}).`);
    }
  }

  if (eq(source.packageName, target.packageName)) {
    notes.push(`${source.name} and ${target.name} share package ${source.packageName}: they compile together, so no reference changes.`);
    return { blocking, notes, users: 0 };
  }

  const targetSees = packageClosure(inventory, target.packageName);
  const sourceSees = packageClosure(inventory, source.packageName);

  // What the object uses, from custom packages the target does not see.
  const used = namesUsedIn(xml);
  used.delete(nameLower);
  const missing = new Map<string, string[]>();
  for (const m of customModels) {
    if (targetSees.has(lc(m.packageName))) continue;
    for (const o of await objectsOf(m.modelFolder)) {
      if (o.name.includes('.') || !used.has(lc(o.name)) || eq(o.name, objectName)) continue;
      const names = missing.get(m.packageName) ?? [];
      if (!names.some(n => eq(n, o.name))) names.push(o.name);
      missing.set(m.packageName, names);
    }
  }
  for (const [pkg, names] of missing) {
    blocking.push(
      `${objectName} uses ${list(names)} from package ${pkg}, which ${target.name} does not reference. ` +
      `Add the reference to ${target.name} first (add-module-reference), or move those objects too.`,
    );
  }

  // Label files of custom packages the target does not see.
  const labelHome = new Map<string, string>();
  for (const m of customModels) for (const id of await labelFilesOf(m.modelFolder)) labelHome.set(lc(id), m.packageName);
  const unseenLabels = [...labelFilesUsedIn(xml)]
    .filter(id => labelHome.has(lc(id)) && !targetSees.has(lc(labelHome.get(lc(id))!)));
  for (const id of unseenLabels) {
    blocking.push(
      `${objectName} uses labels of label file ${id} (package ${labelHome.get(lc(id))}), which ${target.name} does not ` +
      `reference. Add the reference, or give the object labels of a label file ${target.name} sees.`,
    );
  }

  // Code that could see the object before and cannot after.
  const sourceSeesTarget = sourceSees.has(lc(target.packageName));
  let users = 0;
  for (const m of customModels) {
    if (eq(m.packageName, target.packageName)) continue;
    const sees = packageClosure(inventory, m.packageName);
    if (!sees.has(lc(source.packageName))) continue;
    const files: string[] = [];
    for (const o of await objectsOf(m.modelFolder)) {
      if (eq(o.name, objectName) && eq(m.name, source.name)) continue;
      let text: string;
      try { text = await fs.readFile(o.file, 'utf-8'); } catch { continue; }
      if (!text.toLowerCase().includes(nameLower)) continue;
      if (mentions(o.file, text, nameLower)) files.push(`${o.folder}\\${o.name}`);
    }
    if (files.length === 0) continue;
    if (sees.has(lc(target.packageName))) { users += files.length; continue; }
    const cycle = targetSees.has(lc(m.packageName));
    blocking.push(
      `model ${m.name} uses ${objectName} in ${list(files)}, and package ${m.packageName} does not reference ` +
      `${target.packageName}. ` +
      (cycle
        ? `Adding that reference would close a cycle (${target.packageName} already sees ${m.packageName}): ` +
          'move those objects as well, or leave the object where it is.'
        : `Add ${target.packageName} to the references of ${m.name} first (add-module-reference).`),
    );
  }
  if (sourceSeesTarget) notes.push(`${source.name} already references ${target.packageName}.`);

  // Microsoft packages are not scanned for names: say where a type the build misses would come from.
  const msOnlySource = [...sourceSees]
    .filter(p => !targetSees.has(p))
    .map(p => inventory.models.find(m => lc(m.packageName) === p))
    .filter((m): m is ModelEntry => !!m && isMicrosoftModel(m))
    .map(m => m.packageName);
  if (msOnlySource.length) {
    notes.push(
      `Not checked: types from Microsoft packages ${source.name} references and ${target.name} does not ` +
      `(${list([...new Set(msOnlySource)])}). If ${objectName} uses one, the build says so.`,
    );
  }
  return { blocking, notes, users };
}

/** AOT folders whose objects are more than one XML file (ResourceContent, SKILL.md and its resources). */
const OBJECTS_WITH_CONTENT_FILES = new Set(['AxResource', 'AxSkill']);

export async function handleMoveObject(args: Record<string, unknown>, context?: XppServerContext): Promise<Result> {
  const objectType = String(args.objectType ?? '');
  const objectArg = typeof args.objectName === 'string' ? args.objectName : '';
  const targetName = typeof args.targetModel === 'string' ? args.targetModel.trim() : '';
  const dryRun = !(args.dryRun === false || args.dryRun === 'false');

  if (!objectType || !hasAxFolder(objectType)) {
    return fail(`❌ move-object moves an object stored in an Ax* folder. objectType="${objectType}" is not one.`);
  }
  // Only the element would move: the files it consists of stay behind, and it names them by a path
  // inside its model.
  if (OBJECTS_WITH_CONTENT_FILES.has(axFolderForObjectType(objectType))) {
    return fail(
      `❌ Nothing moved: a ${objectType} also has content files next to its XML, which move-object does not move. ` +
      'Create it in the target model with d365fo_file(action="create") from the same content, then delete this one.',
    );
  }
  if (!targetName) return fail('❌ move-object needs targetModel: the custom model to move the object into.');
  if (!objectArg && typeof args.filePath !== 'string') {
    return fail('❌ move-object needs objectName (or filePath) of the object to move.');
  }

  const configManager = getConfigManager();
  await configManager.ensureLoaded();
  const filePath = typeof args.filePath === 'string' && args.filePath
    ? args.filePath
    : await findD365FileOnDisk(objectType, objectArg, args.modelName as string | undefined, args.packagePath as string | undefined);
  if (!filePath) {
    return fail(
      `❌ Nothing moved — no ${objectType} named "${objectArg}" was found on disk. Confirm the name with ` +
      `search(query="${objectArg}"), or pass modelName / filePath.`,
    );
  }
  const objectName = path.basename(filePath, '.xml');
  const axFolder = axFolderForObjectType(objectType);
  if (!eq(path.basename(path.dirname(filePath)), axFolder)) {
    return fail(`❌ Refusing to move ${filePath}: objectType="${objectType}" lives in ${axFolder}, the file does not.`);
  }
  const extraRoots = args.packagePath ? [args.packagePath as string] : undefined;
  const containment = await assertWritePathAllowed(filePath, args.modelName as string | undefined, { extraRoots });
  if (!containment.ok) return fail(`❌ Refusing to move ${filePath}: ${containment.reason ?? 'path containment check failed'}`);
  const sourceName = containment.modelSegment ?? extractModelFromFilePath(filePath) ?? null;
  if (!sourceName) return fail(`❌ Refusing to move ${filePath}: the model it belongs to could not be read from its path.`);

  const roots = [
    args.packagePath as string | undefined,
    await configManager.getCustomPackagesPath?.().catch(() => null),
    ...additionalMetadataRoots(),
    configManager.getPackagePath?.(),
    await configManager.getMicrosoftPackagesPath?.().catch(() => null),
  ];
  const inventory = scanDescriptors(roots);
  const source = findModel(inventory, sourceName);
  const target = findModel(inventory, targetName);

  const standard = (name: string, entry?: ModelEntry) => isStandardModel(name) || (!!entry && isMicrosoftModel(entry));
  if (standard(sourceName, source)) {
    return fail(
      `⛔ Refusing to move "${objectName}": it belongs to the Microsoft model "${sourceName}". ` +
      'Standard objects stay where they are. Extend it in your own model instead.',
    );
  }
  if (!target) {
    const custom = inventory.models.filter(m => !isMicrosoftModel(m)).map(m => m.name);
    return fail(
      `❌ No model named "${targetName}" was found under the package roots.` +
      (custom.length ? ` Custom models: ${list(custom, 20)}.` : ''),
    );
  }
  if (standard(target.name, target)) {
    return fail(
      `⛔ Refusing to move "${objectName}" into "${target.name}": it is a Microsoft model. ` +
      'Objects go into a custom model only.',
    );
  }
  if (eq(target.name, sourceName)) return fail(`❌ "${objectName}" is already in model ${target.name}. Nothing to do.`);
  if (!source) return fail(`❌ Refusing to move "${objectName}": no descriptor of its model "${sourceName}" was found.`);

  const anchor = await resolveAnchorModel(configManager);
  const toolSwitchedModel = configManager.getToolProjectSwitch?.()?.forcedModel ?? null;
  for (const [model, pkg] of [[source.name, source.packageName], [target.name, target.packageName]]) {
    const refusal = crossModelWriteRefusal({
      objectName, objectType, owningModel: model, owningPackage: pkg, activeModel: anchor,
      toolSwitchedModel, action: 'modify', dryRun,
    });
    if (refusal) return fail(refusal);
  }

  const targetPath = path.join(target.modelFolder, axFolder, `${objectName}.xml`);
  const readOnly = readOnlyPathRefusal(targetPath);
  if (readOnly) return fail(`⛔ Refusing to move "${objectName}" into ${target.name}. ${readOnly}`);
  const targetContainment = await assertWritePathAllowed(targetPath, target.name, { extraRoots });
  if (!targetContainment.ok) {
    return fail(`❌ Refusing to move into ${targetPath}: ${targetContainment.reason ?? 'path containment check failed'}`);
  }

  const xml = await fs.readFile(filePath, 'utf-8');
  const plan = await planMove({ inventory, source, target, objectName, axFolder, xml });

  const activeProject = (args.projectPath as string | undefined) || (await configManager.getProjectPath?.()) || undefined;
  const membership = await resolveMembership(axFolder, objectName, activeProject,
    configManager.getProjectsForModel?.(source.name) ?? []);
  const sourceOwners = membership.owners.filter(p => !(configManager.getProjectsForModel?.(target.name) ?? []).includes(p));
  const targetProjects = configManager.getProjectsForModel?.(target.name) ?? [];
  const addTo = targetProjects.length === 1 ? targetProjects[0] : undefined;

  const planLines = (): string[] => [
    `📄 ${filePath}`,
    `   → ${targetPath}`,
    `   model ${source.name} (package ${source.packageName}) → ${target.name} (package ${target.packageName})`,
    '',
    sourceOwners.length
      ? `📁 Project entries: removed from ${sourceOwners.map(projectDisplayName).join(', ')}`
      : `📁 Project entries: no project of ${source.name} lists \`${axFolder}\\${objectName}\``,
    addTo
      ? `   added to ${projectDisplayName(addTo)} (the project of ${target.name})`
      : `   add it to a project of ${target.name} with d365fo_file(action="project", operation="add-object")` +
        (targetProjects.length > 1 ? ` (it has ${targetProjects.length} projects)` : ''),
    ...(plan.users ? ['', `🔗 ${plan.users} file(s) in other models use it and still see it after the move.`] : []),
    ...(plan.notes.length ? ['', ...plan.notes.map(n => `ℹ️ ${n}`)] : []),
  ];

  if (plan.blocking.length) {
    return fail([
      `⛔ ${dryRun ? 'This move would be refused' : 'Refusing to move'} ${objectType} "${objectName}" to ${target.name}. Nothing was written.`,
      '', ...plan.blocking.map(b => `• ${b}`), '', ...planLines(),
    ].join('\n'));
  }
  if (dryRun) {
    return { content: [{ type: 'text', text: [
      `🔍 DRY RUN — nothing written. Move ${objectType} "${objectName}" to ${target.name}`, '', ...planLines(), '',
      '💡 Apply with the same call and dryRun:false.',
    ].join('\n') }] };
  }

  // ── Apply: everything or nothing ──────────────────────────────────────────
  const projects = new ProjectFileManager();
  const removed: string[] = [];
  let added = false;
  try {
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await writeFileAtomic(targetPath, xml);
    for (const p of sourceOwners) {
      await projects.removeFromProject(p, objectType, objectName);
      removed.push(p);
    }
    if (addTo) added = await projects.addToProject(addTo, objectType, objectName, targetPath);
    await fs.unlink(filePath);
  } catch (e: any) {
    const undo: string[] = [];
    if (added && addTo) await projects.removeFromProject(addTo, objectType, objectName).catch(() => undo.push(addTo));
    for (const p of removed) await projects.addToProject(p, objectType, objectName, filePath).catch(() => undo.push(p));
    if (await fs.access(filePath).then(() => true, () => false)) await fs.unlink(targetPath).catch(() => undefined);
    return fail(`❌ Move failed and was rolled back: ${e?.message ?? e}` + (undo.length ? `\n⚠️ Could not restore: ${undo.join(', ')}` : ''));
  }

  // The compiler's copy in the source package would otherwise be deployed by the next Visual Studio build.
  await removeCompilerMetadataFor(filePath);
  const created = lookupCreatedArtifact(filePath);
  if (created) {
    forgetCreatedArtifact(filePath);
    recordCreatedArtifact({ ...created, filePath: targetPath });
  }
  let indexNote = '';
  try {
    (context?.symbolIndex as any)?.removeSymbolsByFile?.(filePath);
    indexNote = await upsertWrittenFileIntoIndex(targetPath, context);
  } catch {
    indexNote = `\n⚠️ Index update failed: run update_symbol_index if "${objectName}" still shows up in ${source.name}.`;
  }
  await bridgeRefreshProvider(context?.bridge).catch(() => undefined);

  return { content: [{ type: 'text', text: [
    `✅ Moved ${objectType} "${objectName}" from ${source.name} to ${target.name}.`, '', ...planLines(), indexNote, '',
    `Next: build both packages (${source.packageName}, ${target.packageName}) with build_d365fo_project — the build is the ` +
    'check for Microsoft types the reference check does not read.',
  ].join('\n') }] };
}
