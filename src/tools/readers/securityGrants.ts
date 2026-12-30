/**
 * Who grants what between privilege, duty and role, read from the symbol index.
 *
 * A role can also name privileges directly and contain other roles. A duty extension adds
 * privileges to a duty, a role extension adds duties and privileges to a role. Their rows are
 * stored under the duty or role they extend, with the extension in extension_name.
 */

import type { SecurityKind } from '../../metadata/securityGrantRows.js';
import { groupByName } from '../../utils/groupByName.js';

export type ReadDb = { prepare(sql: string): { all(...p: unknown[]): unknown[] } };

/** The object at the other end of a grant. */
export interface Granted {
  name: string;
  /** The extensions that add the grant; empty when the duty or role itself has it. */
  extensions: string[];
}

/** `VendInvoiceView`, or `VendInvoiceView (from VendInvoiceMaintain.Extension)`. */
export const grantText = (g: Granted): string =>
  g.extensions.length > 0 ? `${g.name} (from ${g.extensions.join(', ')})` : g.name;

export const dutiesOfPrivileges = (db: ReadDb, privileges: string[]) => holdersOf(db, 'duty', 'privilege', privileges);

export const privilegesOfDuties = (db: ReadDb, duties: string[]) => heldBy(db, 'duty', 'privilege', duties);

export const rolesOfDuties = (db: ReadDb, duties: string[]) => holdersOf(db, 'role', 'duty', duties);

export const dutiesOfRoles = (db: ReadDb, roles: string[]) => heldBy(db, 'role', 'duty', roles);

/** The roles that name the privilege themselves, without a duty in between. */
export const rolesOfPrivileges = (db: ReadDb, privileges: string[]) => holdersOf(db, 'role', 'privilege', privileges);

export const privilegesOfRoles = (db: ReadDb, roles: string[]) => heldBy(db, 'role', 'privilege', roles);

export const subRolesOfRoles = (db: ReadDb, roles: string[]) => heldBy(db, 'role', 'role', roles);

/** A role that has access because it contains a role that has it. */
export interface ContainingRole {
  name: string;
  /** A role it contains: one of those asked about, or another containing role. */
  contains: string;
}

/**
 * The roles that contain one of `roles`, on any level: a role has all access of the roles in
 * it. Every role is visited once, so two roles that contain each other do not loop.
 */
export function rolesContaining(db: ReadDb, roles: string[]): ContainingRole[] {
  const seen = new Set(roles.map(r => r.toLowerCase()));
  const found: ContainingRole[] = [];
  let level = roles;
  while (level.length > 0) {
    const next: string[] = [];
    for (const [contains, outer] of holdersOf(db, 'role', 'role', level)) {
      for (const { name } of outer) {
        if (seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        found.push({ name, contains });
        next.push(name);
      }
    }
    level = next;
  }
  return found;
}

/** The section of a reply that names them; empty when there are none. */
export const containingRolesText = (roles: ContainingRole[]): string =>
  roles.length === 0
    ? ''
    : `Roles that contain these roles (${roles.length}):\n` +
      roles.map(r => `  ${r.name} (contains ${r.contains})\n`).join('');

/** Names without repeats that differ only in case, in the order given. */
export function distinctNames(items: Iterable<{ name: string }>): string[] {
  const byLower = new Map<string, string>();
  for (const { name } of items) if (!byLower.has(name.toLowerCase())) byLower.set(name.toLowerCase(), name);
  return [...byLower.values()];
}

/** Who grants each of `names`. */
const holdersOf = (db: ReadDb, holder: SecurityKind, held: SecurityKind, names: string[]) =>
  readGrants(db, holder, held, { from: 'to_name', to: 'from_name' }, names);

/** What each of `names` grants. */
const heldBy = (db: ReadDb, holder: SecurityKind, held: SecurityKind, names: string[]) =>
  readGrants(db, holder, held, { from: 'from_name', to: 'to_name' }, names);

/**
 * Grants per name in `names`, keyed by the caller's spelling and sorted by name. Always of two
 * given types: a role, a duty and a privilege can share a name.
 */
function readGrants(
  db: ReadDb,
  holder: SecurityKind,
  held: SecurityKind,
  { from, to }: { from: string; to: string },
  names: string[],
): Map<string, Granted[]> {
  if (names.length === 0) return new Map();
  const rows = db
    .prepare(
      `SELECT ${from}, ${to}, extension_name FROM security_grants
       WHERE ${from} IN (${names.map(() => '?').join(',')}) AND from_type = '${holder}' AND to_type = '${held}'
       ORDER BY ${to}, extension_name`,
    )
    .all(...names) as Array<Record<string, string | null>>;
  const byName = groupByName(
    names,
    rows,
    r => r[from]!,
    r => r,
  );
  return new Map([...byName].map(([name, grants]) => [name, mergeSameGrants(grants, to)]));
}

/** Several extensions can add the same grant: one entry that names them all. */
function mergeSameGrants(rows: Array<Record<string, string | null>>, to: string): Granted[] {
  const merged = new Map<string, Granted & { own: boolean }>();
  for (const row of rows) {
    const name = row[to]!;
    const grant = merged.get(name.toLowerCase()) ?? { name, extensions: [], own: false };
    const extension = row.extension_name;
    if (!extension) grant.own = true;
    // Two models can have an extension of the same name.
    else if (!grant.extensions.some(e => e.toLowerCase() === extension.toLowerCase())) grant.extensions.push(extension);
    merged.set(name.toLowerCase(), grant);
  }
  return [...merged.values()].map(g => ({ name: g.name, extensions: g.own ? [] : g.extensions }));
}
