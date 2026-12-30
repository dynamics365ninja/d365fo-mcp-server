/**
 * Who grants what between privilege, duty and role, read from the symbol index.
 *
 * A duty extension adds privileges to a duty, a role extension adds duties to a role. Their
 * rows are stored under the duty or role they extend, with the extension in extension_name.
 */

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

export const dutiesOfPrivileges = (db: ReadDb, privileges: string[]) =>
  readGrants(db, 'security_duty_privileges', 'privilege_name', 'duty_name', privileges);

export const privilegesOfDuties = (db: ReadDb, duties: string[]) =>
  readGrants(db, 'security_duty_privileges', 'duty_name', 'privilege_name', duties);

export const rolesOfDuties = (db: ReadDb, duties: string[]) =>
  readGrants(db, 'security_role_duties', 'duty_name', 'role_name', duties);

export const dutiesOfRoles = (db: ReadDb, roles: string[]) =>
  readGrants(db, 'security_role_duties', 'role_name', 'duty_name', roles);

/** Grants per name in `names`, keyed by the caller's spelling and sorted by name. */
function readGrants(db: ReadDb, table: string, from: string, to: string, names: string[]): Map<string, Granted[]> {
  if (names.length === 0) return new Map();
  const rows = db
    .prepare(
      `SELECT ${from}, ${to}, extension_name FROM ${table}
       WHERE ${from} IN (${names.map(() => '?').join(',')})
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
