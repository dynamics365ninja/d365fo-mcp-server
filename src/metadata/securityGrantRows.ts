/**
 * What a duty or a role grants, as rows of the symbol index: which privileges, duties and
 * roles it names. All kinds of grants are in one table, security_grants. What a re-index
 * clears is in DETAIL_TABLES (objectRows.ts).
 */

import type Database from '../database/sqlite.js';
import { NAME } from './referenceTables.js';

export type SecurityKind = 'privilege' | 'duty' | 'role';

export interface SecurityGrant {
  fromType: SecurityKind;
  /** The duty or role that has the grant; for an extension, the object it extends. */
  from: string;
  toType: SecurityKind;
  to: string;
  /** The extension that adds the grant; null when the duty or role itself has it. */
  extension: string | null;
}

/** The lists of names a parsed duty or role has, and what each one names. */
const GRANT_LISTS: ReadonlyArray<{ holder: SecurityKind; list: string; toType: SecurityKind }> = [
  { holder: 'duty', list: 'privileges', toType: 'privilege' },
  { holder: 'role', list: 'duties', toType: 'duty' },
  { holder: 'role', list: 'privileges', toType: 'privilege' },
  { holder: 'role', list: 'subRoles', toType: 'role' },
];

/** The grants in the parsed file of a duty, a role or an extension of one. */
export function grantsOf(type: string, name: string, data: any): SecurityGrant[] {
  const holder = type.startsWith('security-duty') ? 'duty' : 'role';
  const isExtension = type.endsWith('-extension');
  return GRANT_LISTS.filter(l => l.holder === holder).flatMap(({ list, toType }) =>
    (Array.isArray(data[list]) ? (data[list] as string[]) : []).map(to => ({
      fromType: holder,
      from: isExtension ? data.baseObjectName : name,
      toType,
      to,
      extension: isExtension ? name : null,
    })),
  );
}

/** The statement that stores a grant, and its parameters. */
export function insertGrant(g: SecurityGrant, model: string): [sql: string, ...params: unknown[]] {
  return [
    `INSERT OR IGNORE INTO security_grants (from_type, from_name, to_type, to_name, model, extension_name)
     VALUES (?, ?, ?, ?, ?, ?)`,
    g.fromType,
    g.from,
    g.toType,
    g.to,
    model,
    g.extension,
  ];
}

/**
 * Create security_grants. Call it after `symbols` exists. The rows of the tables it replaces
 * come in with moveOldGrants (schemaUpgrades.ts).
 *
 * Versions up to 1.28 write the same index file but do not know this table. The triggers
 * remove the grants of a duty or role when its symbol is deleted or written again, so that
 * what such a version re-indexes or deletes leaves no grants behind that no longer exist. The
 * symbol must therefore be written before the grants. Both events are needed: INSERT OR
 * REPLACE fires no delete trigger unless recursive_triggers is on.
 *
 * Not in REFERENCE_TABLES: an upgrade can replace those tables, which triggers do not survive.
 */
export function createSecurityGrants(db: Database): void {
  const removeWith = (holder: SecurityKind, type: string, own: (symbol: string) => string) =>
    [
      ['DELETE', 'old'],
      ['INSERT', 'new'],
    ]
      .map(
        ([event, symbol]) => `
    CREATE TRIGGER IF NOT EXISTS grants_${type.replace(/-/g, '_')}_${event.toLowerCase()}
      AFTER ${event} ON symbols WHEN ${symbol}.type = '${type}' BEGIN
      DELETE FROM security_grants WHERE from_type = '${holder}' AND ${own(symbol)}
        AND model = ${symbol}.model COLLATE NOCASE;
    END;`,
      )
      .join('');
  db.exec(`
    CREATE TABLE IF NOT EXISTS security_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_type TEXT NOT NULL,
      from_name ${NAME} NOT NULL,
      to_type TEXT NOT NULL,
      to_name ${NAME} NOT NULL,
      model TEXT NOT NULL,
      extension_name ${NAME}
    );
    CREATE INDEX IF NOT EXISTS idx_sg_from ON security_grants(from_name, from_type);
    CREATE INDEX IF NOT EXISTS idx_sg_to ON security_grants(to_name, to_type);
    CREATE INDEX IF NOT EXISTS idx_sg_model ON security_grants(model);
    CREATE INDEX IF NOT EXISTS idx_sg_extension ON security_grants(extension_name);
    ${(['duty', 'role'] as const)
      .map(
        holder =>
          removeWith(holder, `security-${holder}`, s => `from_name = ${s}.name AND extension_name IS NULL`) +
          removeWith(holder, `security-${holder}-extension`, s => `extension_name = ${s}.name`),
      )
      .join('')}
  `);
}
