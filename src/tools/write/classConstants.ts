/**
 * Constants and static fields of a class, for resolve_references' `Type::member` check.
 *
 * `ContosoHelper::OrderNumber` names a `const` or a static field, not a method. Both are
 * written in the class declaration, and the index has rows for methods only, so every
 * constant used to be reported as a missing static method: 10,818 different ones in the
 * X++ of a full installation, most of it Microsoft's.
 *
 * The declaration is read from the XML copy the index keeps (object_source), which an
 * index-only deployment has too. A name that is not in the copies is looked for in the
 * files as well, because a constant may be newer than the index.
 *
 * What can be reached through a class: its own members, those of its parents, and those
 * of the classes that extend it with [ExtensionOf].
 */

import fs from 'fs';
import { splitTopLevelParams } from '../../metadata/xppDeclaration.js';
import { levenshteinDistance } from '../../utils/fuzzyMatching.js';
import { readStoredObjectXml } from '../../utils/indexedXmlLookup.js';
import { isAotSourcePath, resolveIndexedFilePath } from '../../utils/packagesRoot.js';
import { lookupSymbolsNocase, type DbLike, type SymbolHit } from '../../utils/symbolLookup.js';
import { maskXpp } from '../../utils/xppLexer.js';
import { extractDeclaration } from './inlineXppValidation.js';

/** The types whose declaration can hold a constant. */
const OWNER_TYPES = ['class', 'table'];

const MAX_PARENTS = 10;

export type ConstantLookup =
  | { status: 'found' }
  /** Every declaration was read and none has the name. `names`: what they do have. */
  | { status: 'missing'; names: string[] }
  /** A declaration could not be read, so the name may be there. */
  | { status: 'unreadable'; owner: string };

/** Names of the `const` and `static` members a class declaration declares. */
export function staticMemberNames(declaration: string): string[] {
  const code = maskXpp(declaration)
    // Macro bodies and lines have no `;` of their own, so they would join the next statement.
    .replace(/^[ \t]*#localmacro\b[\s\S]*?^[ \t]*#endmacro\b/gim, '')
    .replace(/^[ \t]*#.*$/gm, '');
  const open = code.indexOf('{');
  if (open < 0) return [];

  const names: string[] = [];
  for (const statement of code.slice(open + 1).split(';')) {
    const [first, ...rest] = splitTopLevelParams(statement, statement);
    if (first === undefined) continue;
    // `[Attribute] public static const str Name = value`: the name ends the part before `=`.
    const head = beforeValue(first.replace(/^\s*(?:\[[^\]]*\]\s*)+/, ''));
    if (!/\b(?:const|static)\b/i.test(head)) continue;
    for (const part of [head, ...rest.map(beforeValue)]) {
      const name = /([A-Za-z_]\w*)\s*(?:\[[^\]]*\]\s*)?$/.exec(part);
      if (name) names.push(name[1]);
    }
  }
  return names;
}

function beforeValue(declarator: string): string {
  return declarator.split('=', 1)[0];
}

/** Look `member` up among the constants and static fields reachable through `className`. */
export function lookupClassConstant(db: DbLike, className: string, member: string): ConstantLookup {
  const { owners, missingParent } = ownersOf(db, className);
  const wanted = member.toLowerCase();
  const has = (names: readonly string[]) => names.some(n => n.toLowerCase() === wanted);

  const names = new Set<string>();
  const withoutCopy = new Set<SymbolHit>();
  for (const owner of owners) {
    const xml = readStoredObjectXml(db, owner.type, owner.name, owner.model ?? '')?.xml;
    const found = namesIn(xml);
    if (!found) withoutCopy.add(owner);
    else if (has(found)) return { status: 'found' };
    else found.forEach(n => names.add(n));
  }

  let unreadable = missingParent;
  for (const owner of owners) {
    const found = namesIn(readFile(owner.file_path));
    if (found && has(found)) return { status: 'found' };
    if (found) found.forEach(n => names.add(n));
    else if (withoutCopy.has(owner)) unreadable ??= owner.name;
  }
  return unreadable === undefined
    ? { status: 'missing', names: [...names] }
    : { status: 'unreadable', owner: unreadable };
}

/**
 * The class itself, its parents, and the extension classes of each of them.
 * `missingParent`: a parent the index does not have (a kernel class, a package not indexed).
 */
function ownersOf(db: DbLike, className: string): { owners: SymbolHit[]; missingParent?: string } {
  const owners: SymbolHit[] = [];
  const visited = new Set<string>();
  let next: string | null = className;
  // `Object` is the kernel's root class: never indexed, and without constants.
  while (next && next.toLowerCase() !== 'object' && visited.size < MAX_PARENTS && !visited.has(next.toLowerCase())) {
    visited.add(next.toLowerCase());
    const hits = lookupSymbolsNocase(db, next, { types: OWNER_TYPES, limit: 5 });
    if (hits.length === 0) return { owners, missingParent: next };
    owners.push(...hits);
    for (const name of extensionClassesOf(db, hits[0].name)) {
      owners.push(...lookupSymbolsNocase(db, name, { types: ['class'], limit: 1 }));
    }
    next = hits[0].extends_class;
  }
  return { owners };
}

function extensionClassesOf(db: DbLike, baseName: string): string[] {
  try {
    const rows = db
      .prepare('SELECT DISTINCT extension_name AS name FROM extension_metadata WHERE base_object_name = ?')
      .all(baseName) as Array<{ name: string }>;
    return rows.map(r => r.name);
  } catch {
    return []; // an index from before extension_metadata existed
  }
}

/** Null when there is no declaration to read. */
function namesIn(xml: string | null | undefined): string[] | null {
  const declaration = xml ? extractDeclaration(xml) : null;
  return declaration === null ? null : staticMemberNames(declaration);
}

function readFile(filePath: string | null): string | null {
  if (!filePath || !isAotSourcePath(filePath)) return null;
  try {
    return fs.readFileSync(resolveIndexedFilePath(filePath), 'utf8');
  } catch {
    return null;
  }
}

/** The declared name closest to a misspelled one: at most two letters differ. */
export function closestName(wanted: string, names: readonly string[]): string | undefined {
  let best: { name: string; distance: number } | undefined;
  for (const name of names) {
    const distance = levenshteinDistance(wanted.toLowerCase(), name.toLowerCase());
    if (distance <= 2 && distance < wanted.length / 2 && (!best || distance < best.distance)) {
      best = { name, distance };
    }
  }
  return best?.name;
}
