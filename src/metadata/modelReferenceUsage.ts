/**
 * Which module references a model's code really uses — get_object_info(objectType="model").
 *
 * The descriptor says what a model MAY use. This reads what its code DOES use: every type its
 * files name (in X++ code, in type properties such as Extends / ExtendedDataType / Table /
 * Object, and the object an extension extends), finds the package that declares each type in
 * the symbol index, and compares that with the references.
 *
 *   • missing — a package the code uses that is neither the model's own nor reachable through
 *     its references. The build fails on it (or a reference only some other model brings in
 *     makes it pass by luck).
 *   • unused  — a direct reference whose package the code names no type of, and without which
 *     every package the code uses stays reachable. The list can be dropped as a whole; a
 *     reference kept for a runtime-only dependency (a type named in a string) looks unused
 *     too, so it is a hint, not a verdict.
 *
 * References are transitive here, as the compiler treats them: a model that references
 * ApplicationSuite sees ApplicationFoundation and ApplicationPlatform through it.
 */

import { readdir, readFile } from 'fs/promises';
import path from 'path';
import { blankCommentsAndStrings } from './xppDeclaration.js';

/** The top-level index types a name can resolve to. */
export const REFERENCE_TYPES = [
  'class', 'table', 'form', 'query', 'view', 'data-entity', 'enum', 'edt', 'report', 'map', 'macro',
  'security-privilege', 'security-duty', 'security-role', 'security-policy',
  'menu-item-display', 'menu-item-action', 'menu-item-output', 'menu',
  'service', 'service-group', 'configuration-key', 'license-code',
] as const;

/** Properties whose value is the name of another object. */
const TYPE_PROPERTIES = [
  'Extends', 'ExtendedDataType', 'EnumType', 'Table', 'RelatedTable', 'Object', 'Class', 'Form', 'Query',
  'DataManagementStagingTable', 'ConfigurationKey', 'RelatedDataEntity', 'DataEntity', 'Entity', 'Menu',
  'MenuItemName', 'SecurityKey', 'ServiceClass', 'Interface', 'Implements', 'FormRef', 'ListPageRef', 'LookupFormMethod',
];
const PROPERTY_RE = new RegExp(`<(${TYPE_PROPERTIES.join('|')})>([A-Za-z_]\\w*)</\\1>`, 'g');

/** Type names one object file uses. Its own name is left out by the caller. */
export function namesUsedIn(xml: string, fileName: string, axFolder: string): Set<string> {
  const names = new Set<string>();
  // The object an extension extends: CustTable.ContosoExt → CustTable.
  if (/Extension$/.test(axFolder) && fileName.includes('.')) names.add(fileName.split('.')[0]);
  for (const m of xml.matchAll(PROPERTY_RE)) names.add(m[2]);
  const code = [...xml.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map(m => m[1]).join('\n');
  if (code) {
    // Case is kept: a type is written as declared (CustTable), a variable usually is not (custTable).
    // A name after `.` or `::` is a member (field, method, enum value), not a type.
    // identifierStr(Address) / literalStr(...) name no type, and the second argument of
    // fieldStr(CustTable, AccountNum), methodStr(...), formControlStr(...) is a member.
    const typesOnly = blankCommentsAndStrings(code)
      .replace(/\b(?:identifierStr|literalStr|varStr|delegateStr)\s*\([^()]*\)/gi, ' ')
      .replace(/\b(\w+(?:Str|Num|Id))\s*\(\s*(\w+)\s*,[^()]*\)/g, '$1($2)');
    for (const m of typesOnly.matchAll(/(?<![\w.:])[A-Za-z_]\w{2,}/g)) names.add(m[0]);
  }
  return names;
}

/** Every name the model's object files use, with one file that uses it. */
export async function namesUsedByModel(modelFolder: string, maxFiles = 50_000): Promise<{ names: Map<string, string>; files: number; truncated: boolean }> {
  const names = new Map<string, string>();
  const own = new Set<string>();
  let files = 0;
  let truncated = false;
  let folders: string[];
  try { folders = (await readdir(modelFolder)).filter(f => /^Ax[A-Za-z]+$/.test(f) && !/^Ax(LabelFile|Resource)$/i.test(f)); } catch { folders = []; }
  for (const folder of folders.sort()) {
    let entries: string[];
    try { entries = (await readdir(path.join(modelFolder, folder))).filter(f => f.toLowerCase().endsWith('.xml')); } catch { continue; }
    for (const entry of entries) {
      if (files >= maxFiles) { truncated = true; break; }
      files++;
      const objectName = entry.slice(0, -4);
      own.add(objectName.toLowerCase());
      let xml: string;
      try { xml = await readFile(path.join(modelFolder, folder, entry), 'utf-8'); } catch { continue; }
      for (const n of namesUsedIn(xml, objectName, folder)) if (!names.has(n)) names.set(n, objectName);
    }
  }
  for (const n of [...names.keys()]) if (own.has(n.toLowerCase())) names.delete(n);
  return { names, files, truncated };
}

export interface ReferenceUsageInput {
  /** The model's own package. */
  packageName: string;
  /** Its direct module references (package names). */
  references: string[];
  /** Package → the packages its models reference. */
  referencesOf: (pkg: string) => string[];
  /** Model name → package, for the index's `model` column. */
  packageOfModel: (model: string) => string | undefined;
  /** Name → one file of the model that uses it. */
  used: Map<string, string>;
  /** Index lookup: the models that declare each name (any of REFERENCE_TYPES). */
  declaringModels: (names: string[]) => Map<string, string[]>;
}

export interface ReferenceUsage {
  /** Package → the types of it the code uses (direct reference or reached through one). */
  usedPackages: Map<string, string[]>;
  missing: Array<{ packageName: string; types: Array<{ type: string; usedIn: string }> }>;
  unused: string[];
  /** Names the index declares in no package (local names, methods, unindexed types). */
  unresolved: number;
}

const lc = (s: string) => s.toLowerCase();

/** The packages reachable from `start` through module references, `start` included. */
export function closureOf(start: string[], referencesOf: (pkg: string) => string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [...start];
  while (stack.length > 0) {
    const p = stack.pop()!;
    if (seen.has(lc(p))) continue;
    seen.add(lc(p));
    stack.push(...referencesOf(p));
  }
  return seen;
}

export function referenceUsage(input: ReferenceUsageInput): ReferenceUsage {
  const declared = input.declaringModels([...input.used.keys()]);
  const reachable = closureOf([input.packageName, ...input.references], input.referencesOf);
  const usedPackages = new Map<string, string[]>();
  const missing = new Map<string, Array<{ type: string; usedIn: string }>>();
  let unresolved = 0;
  for (const [name, usedIn] of input.used) {
    const models = declared.get(name) ?? [];
    const packages = [...new Set(models.map(m => input.packageOfModel(m)).filter((p): p is string => !!p))];
    if (packages.length === 0) { unresolved++; continue; }
    // A name declared in a reachable package is resolved there; only otherwise is it missing.
    const inReach = packages.filter(p => reachable.has(lc(p)));
    if (inReach.length > 0) {
      for (const p of inReach) {
        if (lc(p) === lc(input.packageName)) continue;
        usedPackages.set(p, [...(usedPackages.get(p) ?? []), name]);
      }
    } else {
      for (const p of packages) missing.set(p, [...(missing.get(p) ?? []), { type: name, usedIn }]);
    }
  }
  const usedSet = new Set([...usedPackages.keys()].map(lc));
  // A reference is unused when the code names no type of its own package and every package the
  // code does use stays reachable without it. Decided one at a time against the references still
  // kept, so the whole list can go together: two references that both bring in a used package
  // are not both reported. ("Reaches a used package" alone is no test: nearly every package
  // reaches ApplicationPlatform, so nothing was ever reported unused.)
  const kept = [...input.references];
  const unused: string[] = [];
  for (const r of input.references) {
    if (usedSet.has(lc(r))) continue;
    const without = kept.filter(k => k !== r);
    const reach = closureOf([input.packageName, ...without], input.referencesOf);
    if ([...usedSet].every(p => reach.has(p))) {
      unused.push(r);
      kept.splice(kept.indexOf(r), 1);
    }
  }
  return {
    usedPackages,
    missing: [...missing].map(([packageName, types]) => ({ packageName, types })).sort((a, b) => b.types.length - a.types.length),
    unused,
    unresolved,
  };
}

export function renderReferenceUsage(u: ReferenceUsage, references: string[], files: number, truncated: boolean): string[] {
  const lines = ['## Reference usage (read from the code)', ''];
  lines.push(`${files} object file(s) read${truncated ? ' (stopped early)' : ''}.`, '');
  if (u.missing.length > 0) {
    lines.push('Missing references — packages the code uses that no reference reaches:');
    for (const m of u.missing) {
      const ex = m.types.slice(0, 3).map(t => `${t.type} (in ${t.usedIn})`).join(', ');
      lines.push(`- ❌ ${m.packageName}: ${m.types.length} type(s), e.g. ${ex}`);
    }
    lines.push('');
  }
  if (u.unused.length > 0) {
    lines.push('Unused references — no type of the package is used, and every package the code uses stays reachable without them:');
    for (const r of u.unused) lines.push(`- ⚠️ ${r}`);
    lines.push('A type named only in a string (runtime lookup) does not count, so check before removing one.', '');
  }
  const used = references.filter(r => !u.unused.some(x => lc(x) === lc(r)));
  if (used.length > 0) {
    lines.push('Used references: ' + used.map(r => {
      const n = [...u.usedPackages].filter(([p]) => lc(p) === lc(r)).reduce((s, [, t]) => s + t.length, 0);
      return n > 0 ? `${r} (${n} type${n === 1 ? '' : 's'})` : `${r} (through what it references)`;
    }).join(', ') + '.');
  }
  if (u.missing.length === 0 && u.unused.length === 0) lines.push('✅ Every reference is used and no used package is missing.');
  return lines;
}
