/**
 * Table inheritance: the tables a table extends (`AgreementLineQuantityCommitment` extends
 * `AgreementLine`). X++ reads their fields and calls their methods through the child.
 *
 * The symbol row of a table holds no parent, so `inheritanceAncestors` finds none for a
 * table. The XML copy that the index keeps (object_source) has it.
 */

import { readStoredObjectXml } from './indexedXmlLookup.js';
import { lookupSymbolNocase, type DbLike } from './symbolLookup.js';

/** The table a table extends, when it supports inheritance; undefined otherwise. */
export function inheritanceParent(tableXml: string): string | undefined {
  // Table-level properties come before the field list; a field never has <Extends>.
  const head = tableXml.split(/<Fields[\s>]/i)[0];
  if (!/<SupportInheritance>\s*Yes\s*<\/SupportInheritance>/i.test(head)) return undefined;
  return /<Extends>\s*(\w+)\s*<\/Extends>/i.exec(head)?.[1];
}

export interface ParentTables {
  /** Nearest first, in the casing of the index; the table itself is not one of them. */
  tables: string[];
  /**
   * Set when the chain could not be followed to its end, so `tables` may not be all of them:
   * the table it stopped at, which the index does not hold or has no copy of the XML of.
   */
  stoppedAt?: { table: string; reason: 'not-indexed' | 'no-stored-xml' };
}

/** For a name that is no table in the index (a new table, a view) the chain stops at that name. */
export function parentTablesOf(db: DbLike, tableName: string): ParentTables {
  const tables: string[] = [];
  const seen = new Set<string>();
  let name = tableName;
  for (;;) {
    const table = lookupSymbolNocase(db, name, ['table']);
    if (!table) return { tables, stoppedAt: { table: name, reason: 'not-indexed' } };
    if (seen.has(table.name)) return { tables }; // a chain that runs in a circle
    if (seen.size > 0) tables.push(table.name);
    seen.add(table.name);

    const xml = readStoredObjectXml(db, 'table', table.name, table.model ?? '')?.xml;
    if (!xml) return { tables, stoppedAt: { table: table.name, reason: 'no-stored-xml' } };
    const parent = inheritanceParent(xml);
    if (!parent) return { tables };
    name = parent;
  }
}
