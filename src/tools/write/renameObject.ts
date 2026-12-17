/**
 * d365fo_file(action="modify", operation="rename-object") — rename a class,
 * table, EDT or enum of a model this workspace develops, with its references.
 *
 * Without it an agent renames by hand: create a copy under the new name, edit
 * every reference with replace-code / modify-property, delete the old file, and
 * fix the project entries. That is dozens of calls, none atomic, and the project
 * entry is the step that gets forgotten. This is one call, a dry run by default:
 *
 *   • the object's own file: renamed to <newName>.xml, its root <Name> and every
 *     reference to it in its own X++ (class declaration, Old::find(), …);
 *   • every <Content Include> of a project of the owning model that lists it;
 *   • references in the X++ and metadata of the workspace models
 *     (workspace/workspaceModels.ts), read from the files on disk. The symbol
 *     index and the xref database lag the files (the xref only knows what the
 *     last build compiled), and a rename that misses a reference leaves a compile
 *     error, so the files are the source. labels(action="rename") made the same
 *     choice.
 *
 * A reference is rewritten only where it can only mean this object:
 *   • X++: the exact identifier (X++ is case-insensitive, so a different-case
 *     match is usually a variable, `ContosoFoo contosoFoo;`), not a member
 *     (`x.Name`, `x::Name`, `Name.field`), not inside a string or comment, and,
 *     as an argument of an intrinsic (tableStr, formStr, fieldNum, …), only as
 *     the first argument of an intrinsic of this object's kind. A form named
 *     after its table (`formStr(ContosoFoo)`) or a field named after its EDT
 *     (`fieldNum(ContosoTable, ContosoAmount)`) is not this object.
 *   • metadata: an element whose whole value is the name, and only the elements
 *     that name an object of this kind (<ExtendedDataType> for an EDT, <Table> /
 *     <RelatedTable> for a table, …). A field, a data source and a form are
 *     often named after the object they use, so <Name>, <DataSource> or <Field>
 *     with the same value are a different element.
 * Every other occurrence is listed for review and left alone.
 *
 * Refused: objects of a standard Microsoft model or a model the workspace does
 * not develop (the cross-model guard), objects with an extension in a model the
 * workspace does not develop (that code would stop compiling), and metadata
 * extensions (`<Name>.<Suffix>`), whose own file and name would need the rename
 * too. A Chain-of-Command class of the workspace is fine: its
 * [ExtensionOf(classStr(<Name>))] is an ordinary reference.
 *
 * Labels are not touched: a label id that repeats the object name is text.
 */

import * as fs from 'fs/promises';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager, extractModelFromFilePath } from '../../utils/configManager.js';
import { isStandardModel } from '../../utils/modelClassifier.js';
import { additionalMetadataRoots, readOnlyPathRefusal } from '../../utils/additionalMetadataPaths.js';
import { assertWritePathAllowed } from '../../utils/pathContainment.js';
import { findD365FileOnDisk, modelsHoldingObject } from '../../utils/objectFileLookup.js';
import { PackageResolver } from '../../utils/packageResolver.js';
import { writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { crossModelWriteRefusal } from '../../utils/crossModelWriteGuard.js';
import { ProjectFileManager } from '../../workspace/projectFile.js';
import { axFolderForObjectType, resolveMembership, projectDisplayName } from '../../workspace/projectMembership.js';
import { workspaceModels } from '../../workspace/workspaceModels.js';
import { resolveAnchorModel } from './writeAnchorGuard.js';
import { upsertWrittenFileIntoIndex } from './inlineIndexUpsert.js';
import { removeCompilerMetadataFor } from '../sdlc/compilerMetadataPrune.js';
import { forgetCreatedArtifact, lookupCreatedArtifact, recordCreatedArtifact } from '../../workspace/createdArtifactLedger.js';
import { bridgeRefreshProvider } from '../../bridge/index.js';

type Result = { content: Array<{ type: string; text: string }>; isError?: boolean };
type Kind = 'class' | 'table' | 'edt' | 'enum';

const fail = (text: string): Result => ({ content: [{ type: 'text', text }], isError: true });

/** Intrinsics whose FIRST argument names an object of the kind. Lower-cased. */
const KIND_INTRINSICS: Record<Kind, string[]> = {
  class: ['classstr', 'classnum', 'methodstr', 'staticmethodstr', 'delegatestr', 'attributestr'],
  table: ['tablestr', 'tablenum', 'tablepname', 'fieldnum', 'fieldstr', 'fieldpname', 'fieldid2name',
    'tablemethodstr', 'tablestaticmethodstr', 'tablefieldgroupstr', 'indexstr', 'indexnum'],
  edt: ['extendedtypestr', 'extendedtypenum'],
  enum: ['enumstr', 'enumnum', 'enumcnt', 'enumliteralstr'],
};

/** Metadata elements whose whole value names an object of the kind. */
const KIND_ELEMENTS: Record<Kind, string[]> = {
  class: ['Class'],
  table: ['Table', 'RelatedTable', 'ReferenceTable', 'MappingTable'],
  edt: ['ExtendedDataType'],
  enum: ['EnumType'],
};

/** A call that looks like a compile-time intrinsic: formStr, tableNum, enumCnt, fieldPName, … */
const INTRINSIC_SHAPE = /(Str|Num|Cnt|PName|2Name)$/;

const isIdentChar = (c: string | undefined) => !!c && /[A-Za-z0-9_]/.test(c);

/** One planned change or one occurrence left for review, with its line. */
export interface Occurrence { line: number; text: string }

export interface XppRewrite { text: string; edits: Occurrence[]; review: Occurrence[] }

function lineAt(src: string, offset: number): Occurrence {
  const start = src.lastIndexOf('\n', offset - 1) + 1;
  const endNl = src.indexOf('\n', offset);
  const end = endNl < 0 ? src.length : endNl;
  return { line: src.slice(0, offset).split('\n').length, text: src.slice(start, end).trim() };
}

/**
 * The function an argument at `offset` belongs to and whether it is the first
 * argument, or null when the token is not directly an argument of a call.
 */
function enclosingCall(src: string, offset: number): { fn: string; first: boolean } | null {
  let i = offset - 1;
  while (i >= 0 && /\s/.test(src[i])) i--;
  if (src[i] !== '(' && src[i] !== ',') return null;
  const first = src[i] === '(';
  if (!first) {
    // Back to the '(' that opened this argument list.
    let depth = 0;
    for (i--; i >= 0; i--) {
      const c = src[i];
      if (c === ')') depth++;
      else if (c === '(') { if (depth === 0) break; depth--; }
      else if (c === ';' || c === '{' || c === '}') return null;
    }
    if (i < 0) return null;
  }
  let j = i - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  const end = j + 1;
  while (j >= 0 && isIdentChar(src[j])) j--;
  const fn = src.slice(j + 1, end);
  return fn ? { fn, first } : null;
}

/**
 * Rewrite references to `oldName` in X++ source. Strings and comments are skipped
 * (their occurrences are reported for review), as is every occurrence that is not
 * certainly this object — see the header.
 */
export function rewriteXppReferences(src: string, oldName: string, newName: string, kind: Kind): XppRewrite {
  const edits: Occurrence[] = [];
  const review: Occurrence[] = [];
  const lowerOld = oldName.toLowerCase();
  let out = '';
  let i = 0;
  const reviewText = (from: number, to: number) => {
    const seg = src.slice(from, to);
    const re = new RegExp(`(?<![A-Za-z0-9_])${oldName}(?![A-Za-z0-9_])`, 'gi');
    for (const m of seg.matchAll(re)) review.push(lineAt(src, from + (m.index ?? 0)));
  };
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    let end = -1;
    if (c === '/' && next === '/') {
      end = src.indexOf('\n', i); if (end < 0) end = src.length;
    } else if (c === '/' && next === '*') {
      end = src.indexOf('*/', i + 2); end = end < 0 ? src.length : end + 2;
    } else if (c === '"' || c === "'") {
      const verbatim = src[i - 1] === '@';
      end = i + 1;
      while (end < src.length) {
        if (!verbatim && src[end] === '\\') { end += 2; continue; }
        if (src[end] === c) {
          if (verbatim && src[end + 1] === c) { end += 2; continue; }
          break;
        }
        end++;
      }
      end = Math.min(end + 1, src.length);
    }
    if (end > i) {
      reviewText(i, end);
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (/[A-Za-z_]/.test(c) && !isIdentChar(src[i - 1])) {
      let e = i;
      while (isIdentChar(src[e])) e++;
      const word = src.slice(i, e);
      if (word.toLowerCase() === lowerOld) {
        const prev = src[i - 1];
        const after = src[e];
        let rewrite = word === oldName && prev !== '.' && prev !== ':' && prev !== '#' && after !== '.';
        // Only a bare argument can be an intrinsic's object name: `any2Str(Name::find())` is a call.
        if (rewrite && /^\s*[,)]/.test(src.slice(e, e + 40))) {
          const call = enclosingCall(src, i);
          if (call && INTRINSIC_SHAPE.test(call.fn)) {
            rewrite = call.first && KIND_INTRINSICS[kind].includes(call.fn.toLowerCase());
          }
        }
        if (rewrite) { edits.push(lineAt(src, i)); out += newName; } else { review.push(lineAt(src, i)); out += word; }
      } else {
        out += word;
      }
      i = e;
      continue;
    }
    out += c;
    i++;
  }
  return { text: out, edits, review };
}

/**
 * Rewrite one AOT XML file: X++ inside CDATA with rewriteXppReferences, the
 * metadata elements of this kind outside it, and — for the object's own file —
 * its root <Name>. Occurrences outside CDATA that are none of these are review.
 */
export function rewriteAotXml(
  xml: string, oldName: string, newName: string, kind: Kind, opts: { ownFile: boolean; axFolder: string },
): XppRewrite {
  const edits: Occurrence[] = [];
  const review: Occurrence[] = [];
  const elements = new Set(KIND_ELEMENTS[kind]);
  // <Extends> names a parent of the same type: a table's base table, an EDT's base EDT.
  if ((kind === 'table' && opts.axFolder === 'AxTable') || (kind === 'edt' && opts.axFolder.startsWith('AxEdt'))) {
    elements.add('Extends');
  }
  // A menu item's <Object> is a class only when it says so: by default it is a
  // form, and a form is usually named after its table.
  if (kind === 'class' && /<ObjectType>Class<\/ObjectType>/.test(xml)) elements.add('Object');

  let rootNamePending = opts.ownFile;
  const parts = xml.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/);
  let offset = 0;
  const rebuilt = parts.map(part => {
    const base = offset;
    offset += part.length;
    if (part.startsWith('<![CDATA[')) {
      const r = rewriteXppReferences(part, oldName, newName, kind);
      const shift = (o: Occurrence) => ({ line: o.line + xml.slice(0, base).split('\n').length - 1, text: o.text });
      edits.push(...r.edits.map(shift));
      review.push(...r.review.map(shift));
      return r.text;
    }
    const classified = new Set<number>();
    const text = part.replace(/<(\w+)>(\s*)([A-Za-z0-9_]+)(\s*)<\/\1>/g, (whole, tag: string, ws1: string, value: string, ws2: string, at: number) => {
      const isRootName = tag === 'Name' && rootNamePending;
      if (tag === 'Name') rootNamePending = false;
      if (value !== oldName) return whole;
      classified.add(at + tag.length + 2 + ws1.length);
      const where = lineAt(xml, base + at);
      if (isRootName || elements.has(tag)) {
        edits.push(where);
        return `<${tag}>${ws1}${newName}${ws2}</${tag}>`;
      }
      review.push(where);
      return whole;
    });
    // Anything else naming it (Name.Suffix extension names, attribute values, a
    // different-case spelling): listed, never written. Label ids (`@File:Name`) are text.
    for (const m of part.matchAll(new RegExp(`(?<![A-Za-z0-9_:])${oldName}(?![A-Za-z0-9_])`, 'gi'))) {
      if (!classified.has(m.index ?? -1)) review.push(lineAt(xml, base + (m.index ?? 0)));
    }
    return text;
  });
  return { text: rebuilt.join(''), edits, review };
}

/** Every .xml file under a model directory, except label files. */
async function modelXmlFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string) => {
    let entries: import('fs').Dirent[];
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'AxLabelFile') await walk(full); }
      else if (e.name.toLowerCase().endsWith('.xml')) out.push(full);
    }
  };
  await walk(dir);
  return out;
}

interface ForeignExtension { name: string; model: string; type: string }

/** Extensions of the object, and classes that extend it, as the symbol index knows them. */
function extensionsOf(context: XppServerContext | undefined, objectName: string): ForeignExtension[] {
  try {
    const db = (context?.symbolIndex as any)?.getReadDb?.();
    if (!db) return [];
    const ext = db.prepare(
      `SELECT extension_name AS name, model, extension_type AS type FROM extension_metadata
       WHERE base_object_name = ? COLLATE NOCASE`,
    ).all(objectName) as ForeignExtension[];
    const sub = db.prepare(
      `SELECT name, model, 'subclass' AS type FROM symbols
       WHERE type = 'class' AND parent_name IS NULL AND extends_class = ? COLLATE NOCASE`,
    ).all(objectName) as ForeignExtension[];
    return [...ext, ...sub];
  } catch {
    return [];
  }
}

const eq = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function renderOccurrences(items: Array<{ file: string; at: Occurrence[] }>, mark: string, cap: number): string[] {
  const lines: string[] = [];
  let shown = 0;
  let total = 0;
  for (const { file, at } of items) {
    total += at.length;
    if (shown >= cap) continue;
    lines.push(`  ${file}`);
    for (const o of at) {
      if (shown >= cap) break;
      lines.push(`    ${mark} line ${o.line}: ${o.text.length > 140 ? `${o.text.slice(0, 140)}…` : o.text}`);
      shown++;
    }
  }
  if (total > shown) lines.push(`  … and ${total - shown} more`);
  return lines;
}

export async function handleRenameObject(args: Record<string, unknown>, context?: XppServerContext): Promise<Result> {
  const objectType = String(args.objectType ?? '');
  const kind = (['class', 'table', 'edt', 'enum'] as const).find(k => k === objectType);
  const oldArg = typeof args.objectName === 'string' ? args.objectName : '';
  const newName = typeof args.newObjectName === 'string' ? args.newObjectName.trim() : '';
  const dryRun = !(args.dryRun === false || args.dryRun === 'false');

  if (!kind) {
    return fail(`❌ rename-object renames a class, table, edt or enum. objectType="${objectType}" is not one of them.`);
  }
  if (!newName || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName)) {
    return fail(`❌ rename-object needs newObjectName: the new name, letters, digits and underscores (got "${newName}").`);
  }
  if (!oldArg && typeof args.filePath !== 'string') {
    return fail('❌ rename-object needs objectName (or filePath) of the object to rename.');
  }

  const configManager = getConfigManager();
  await configManager.ensureLoaded();
  const filePath = typeof args.filePath === 'string' && args.filePath
    ? args.filePath
    : await findD365FileOnDisk(objectType, oldArg, args.modelName as string | undefined, args.packagePath as string | undefined);
  if (!filePath) {
    return fail(
      `❌ Nothing renamed — no ${objectType} named "${oldArg}" was found on disk. Confirm the name with ` +
      `search(query="${oldArg}"), or pass modelName / filePath.`,
    );
  }
  const oldName = path.basename(filePath, '.xml');
  if (oldName === newName) return fail(`❌ "${oldName}" already has that name. Nothing to do.`);
  if (eq(oldName, newName)) {
    return fail(
      `❌ "${oldName}" → "${newName}" changes only the case. X++ names are case-insensitive and so is the ` +
      `file system on Windows, so a case-only rename is not done here: change the case in Visual Studio.`,
    );
  }

  const extraRoots = args.packagePath ? [args.packagePath as string] : undefined;
  const containment = await assertWritePathAllowed(filePath, args.modelName as string | undefined, { extraRoots });
  if (!containment.ok) return fail(`❌ Refusing to rename ${filePath}: ${containment.reason ?? 'path containment check failed'}`);
  const axFolder = axFolderForObjectType(objectType);
  if (!eq(path.basename(path.dirname(filePath)), axFolder)) {
    return fail(`❌ Refusing to rename ${filePath}: objectType="${objectType}" lives in ${axFolder}, the file does not.`);
  }

  const owningModel = containment.modelSegment ?? extractModelFromFilePath(filePath) ?? null;
  if (owningModel && isStandardModel(owningModel)) {
    return fail(
      `⛔ Refusing to rename "${oldName}": it belongs to the standard Microsoft model "${owningModel}". ` +
      `Standard objects cannot be renamed. Extend it, or create your own object.`,
    );
  }
  const anchor = await resolveAnchorModel(configManager);
  const refusal = crossModelWriteRefusal({
    objectName: oldName, objectType, owningModel,
    owningPackage: containment.packageSegment, activeModel: anchor,
    toolSwitchedModel: configManager.getToolProjectSwitch?.()?.forcedModel ?? null,
    action: 'modify', dryRun,
  });
  if (refusal) return fail(refusal);

  // ── Models whose code is rewritten ────────────────────────────────────────
  const modelDir = path.dirname(path.dirname(filePath));
  const devModels = [owningModel, anchor, ...workspaceModels(anchor).map(m => m.name)]
    .filter((m, i, all): m is string => !!m && !isStandardModel(m) && all.findIndex(o => eq(o, m)) === i);

  const blocking = extensionsOf(context, oldName).filter(x =>
    !devModels.some(m => eq(m, x.model)) || (x.type !== 'class-extension' && x.type !== 'subclass'));
  if (blocking.length > 0) {
    return fail(
      `⛔ Refusing to rename "${oldName}": ${blocking.length} object(s) extend it that this rename cannot update.\n` +
      blocking.slice(0, 10).map(x => `  • ${x.name} (${x.type}, model ${x.model})` +
        (devModels.some(m => eq(m, x.model))
          ? ' — a metadata extension: its own name and file carry the old name'
          : ' — in a model this workspace does not develop, which would stop compiling')).join('\n') +
      `\nNothing was ${dryRun ? 'planned' : 'written'}.`,
    );
  }

  // ── Collision ─────────────────────────────────────────────────────────────
  const newPath = path.join(path.dirname(filePath), `${newName}.xml`);
  const taken = await fs.access(newPath).then(() => true, () => false);
  const holders = context?.symbolIndex ? modelsHoldingObject(context.symbolIndex as any, objectType, newName) : [];
  if (taken || holders.length > 0) {
    return fail(
      `❌ A ${objectType} named "${newName}" already exists` +
      (holders.length ? ` (model ${holders.join(', ')})` : ` (${newPath})`) + '. Choose another name.',
    );
  }

  // ── Plan ──────────────────────────────────────────────────────────────────
  const scanDirs: Array<{ model: string; dir: string }> = [{ model: owningModel ?? '', dir: modelDir }];
  const roots = [path.dirname(path.dirname(modelDir)), args.packagePath as string | undefined,
    await configManager.getCustomPackagesPath?.(), ...additionalMetadataRoots(), configManager.getPackagePath?.()]
    .filter((r): r is string => !!r);
  const unresolved: string[] = [];
  for (const model of devModels) {
    if (eq(model, owningModel)) continue;
    const hit = await new PackageResolver(roots).resolve(model).catch(() => null);
    if (hit) scanDirs.push({ model, dir: path.join(hit.rootPath, hit.packageName, model) });
    else unresolved.push(model);
  }

  const ownXml = await fs.readFile(filePath, 'utf-8');
  const own = rewriteAotXml(ownXml, oldName, newName, kind, { ownFile: true, axFolder });
  const changes: Array<{ file: string; original: string; text: string; edits: Occurrence[] }> = [];
  const reviews: Array<{ file: string; at: Occurrence[] }> = own.review.length ? [{ file: filePath, at: own.review }] : [];
  const seen = new Set([path.resolve(filePath).toLowerCase()]);
  for (const { dir } of scanDirs) {
    for (const file of await modelXmlFiles(dir)) {
      const key = path.resolve(file).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const original = await fs.readFile(file, 'utf-8');
      if (!original.toLowerCase().includes(oldName.toLowerCase())) continue;
      const folder = path.basename(path.dirname(file));
      const r = rewriteAotXml(original, oldName, newName, kind, { ownFile: false, axFolder: folder });
      if (r.edits.length) changes.push({ file, original, text: r.text, edits: r.edits });
      if (r.review.length) reviews.push({ file, at: r.review });
    }
  }

  const readOnlyChange = changes.map(c => readOnlyPathRefusal(c.file)).find(Boolean);
  if (readOnlyChange) {
    return fail(`⛔ Refusing to rename "${oldName}": a reference to it cannot be updated. ${readOnlyChange}\nNothing was ${dryRun ? 'planned' : 'written'}.`);
  }

  const activeProject = (args.projectPath as string | undefined) || (await configManager.getProjectPath?.()) || undefined;
  const membership = await resolveMembership(axFolder, oldName, activeProject,
    configManager.getProjectsForModel?.(owningModel ?? anchor) ?? []);

  const refCount = changes.reduce((s, c) => s + c.edits.length, 0);
  const report: string[] = [];
  const planLines = (): string[] => [
    `📄 ${filePath}`,
    `   → ${newPath} (${own.edits.length} edit(s) in the file itself)`,
    ...renderOccurrences([{ file: path.basename(newPath), at: own.edits }], dryRun ? '○' : '✔', 20),
    '',
    `🔗 References: ${refCount} in ${changes.length} file(s) of model(s) ${scanDirs.map(s => s.model).join(', ')}`,
    ...renderOccurrences(changes.map(c => ({ file: c.file, at: c.edits })), dryRun ? '○' : '✔', 150),
    '',
    membership.owners.length
      ? `📁 Project entries: ${membership.owners.map(projectDisplayName).join(', ')} (\`${axFolder}\\${oldName}\` → \`${axFolder}\\${newName}\`)`
      : `📁 Project entries: no project of the model lists \`${axFolder}\\${oldName}\`${membership.status === 'unknown' ? ' (no .rnrproj could be read)' : ''}.`,
    ...(reviews.length
      ? ['', `👀 Not changed, check by hand (strings, comments, other elements with the same value, a different case):`,
        ...renderOccurrences(reviews, '•', 50)]
      : []),
    ...(unresolved.length ? ['', `⚠️ Not searched (package folder not found): ${unresolved.join(', ')}.`] : []),
    ...(kind === 'table'
      ? ['', `⚠️ A renamed table is a new table to database sync: rows of "${oldName}" are not carried over to "${newName}".`]
      : []),
  ];

  if (dryRun) {
    report.push(`🔍 DRY RUN — nothing written. ${objectType} "${oldName}" → "${newName}"`, '', ...planLines(), '',
      `💡 Apply with the same call and dryRun:false.`);
    return { content: [{ type: 'text', text: report.join('\n') }] };
  }

  // ── Apply: everything or nothing ──────────────────────────────────────────
  const written: Array<{ file: string; original: string }> = [];
  const projectsDone: string[] = [];
  const projects = new ProjectFileManager();
  try {
    await writeFileAtomic(newPath, own.text);
    for (const c of changes) {
      await writeFileAtomic(c.file, c.text);
      written.push({ file: c.file, original: c.original });
    }
    for (const p of membership.owners) {
      await projects.removeFromProject(p, objectType, oldName);
      projectsDone.push(p);
      await projects.addToProject(p, objectType, newName, newPath);
    }
    await fs.unlink(filePath);
  } catch (e: any) {
    const undo: string[] = [];
    for (const w of written) await writeFileAtomic(w.file, w.original).catch(() => undo.push(w.file));
    for (const p of projectsDone) {
      await projects.removeFromProject(p, objectType, newName).catch(() => false);
      await projects.addToProject(p, objectType, oldName, filePath).catch(() => undo.push(p));
    }
    await fs.unlink(newPath).catch(() => undefined);
    return fail(
      `❌ Rename failed and was rolled back: ${e?.message ?? e}` +
      (undo.length ? `\n⚠️ Could not restore: ${undo.join(', ')}` : ''),
    );
  }

  // The compiler's copy of the old name would otherwise be deployed by the next Visual Studio build.
  await removeCompilerMetadataFor(filePath);
  const created = lookupCreatedArtifact(filePath);
  if (created) {
    forgetCreatedArtifact(filePath);
    recordCreatedArtifact({ ...created, filePath: newPath, objectName: newName });
  }

  let indexNote = '';
  try {
    (context?.symbolIndex as any)?.removeSymbolsByFile?.(filePath);
    for (const f of [newPath, ...changes.map(c => c.file)]) indexNote += await upsertWrittenFileIntoIndex(f, context);
  } catch {
    indexNote = `\n⚠️ Index update failed: run update_symbol_index if "${oldName}" still shows up.`;
  }
  await bridgeRefreshProvider(context?.bridge).catch(() => undefined);

  report.push(`✅ Renamed ${objectType} "${oldName}" → "${newName}".`, '', ...planLines(), indexNote,
    '', `Next: build_d365fo_project — the build is the check that no reference was missed.`);
  return { content: [{ type: 'text', text: report.join('\n') }] };
}
