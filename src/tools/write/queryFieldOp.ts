/**
 * add-query-field: the dispatcher-facing half. Resolves the data source list from the
 * call arguments, probes the index for the field, and hands the splice to the writer.
 */

import { directXmlAddQueryField } from './directXmlWriters.js';
import { normalizeTagsInput } from '../xml/tagsEdit.js';

interface QueryFieldArgs {
  fieldName?: string;
  fieldAlias?: string;
  dataSource?: string;
  dataSourceName?: string;
  dataSources?: string[];
  tags?: unknown;
}

/** Kernel-supplied columns: never declared on a table, so neither the index nor its XML lists them. */
export const SYSTEM_FIELDS: ReadonlySet<string> = new Set([
  'recid', 'recversion', 'partition', 'dataareaid', 'tableid',
  'createdby', 'createddatetime', 'createdtransactionid',
  'modifiedby', 'modifieddatetime', 'modifiedtransactionid',
]);

/**
 * Is `field` a column of `table` (or of a field-adding extension of it) per the index?
 * 'no' only when the table's columns are indexed and the field is in none of them;
 * 'unknown' for a table the index lists no columns of, a derived table or view (it
 * inherits columns the index lists under its base), and an unreadable index.
 */
export function indexedTableFieldStatus(db: any, table: string, field: string): 'yes' | 'no' | 'unknown' {
  if (SYSTEM_FIELDS.has(field.toLowerCase())) return 'yes';
  try {
    const own = db
      .prepare("SELECT COUNT(*) AS c FROM symbols WHERE parent_name = ? AND type = 'field'")
      .get(table) as { c?: number } | undefined;
    if (!own?.c) return 'unknown';
    const hit = db
      .prepare("SELECT 1 FROM symbols WHERE parent_name = ? AND type = 'field' AND name = ? COLLATE NOCASE LIMIT 1")
      .get(table, field);
    if (hit) return 'yes';
    const base = db
      .prepare("SELECT extends_class FROM symbols WHERE name = ? COLLATE NOCASE AND type IN ('table','view','map') LIMIT 1")
      .get(table) as { extends_class?: string | null } | undefined;
    if (base?.extends_class) return 'unknown';
    const rows = db
      .prepare(
        "SELECT added_fields FROM extension_metadata WHERE base_object_name = ? COLLATE NOCASE " +
        "AND extension_type IN ('table-extension','view-extension','map-extension','data-entity-extension')",
      )
      .all(table) as Array<{ added_fields: string | null }>;
    for (const r of rows) {
      for (const f of JSON.parse(r.added_fields || '[]') as unknown[]) {
        const n = typeof f === 'string' ? f : (f as { name?: string })?.name ?? '';
        if (n.toLowerCase() === field.toLowerCase()) return 'yes';
      }
    }
    return 'no';
  } catch {
    return 'unknown';
  }
}

/** indexedTableFieldStatus as a gate: only a field the index rules out blocks a write. */
export function indexedTableHasField(db: any, table: string, field: string): boolean {
  return indexedTableFieldStatus(db, table, field) !== 'no';
}

/** Null when a required argument is missing, so the dispatcher answers with the full op-spec. */
export async function runAddQueryField(
  filePath: string,
  args: QueryFieldArgs,
  symbolIndex: { getReadDb?: () => unknown } | undefined,
): Promise<{ success: boolean; message: string } | null> {
  const names = [...(Array.isArray(args.dataSources) ? args.dataSources : []), args.dataSource, args.dataSourceName]
    .filter((n): n is string => typeof n === 'string' && n !== '')
    .filter((n, i, all) => all.indexOf(n) === i);
  if (names.length === 0 || !args.fieldName) return null;

  const db = symbolIndex?.getReadDb?.();
  // AxQuerySimpleDataSourceField has a Tags property (Name, Tags, [DerivedTable,] Field); '' = none.
  const tags = normalizeTagsInput(args.tags) || undefined;
  return directXmlAddQueryField(
    filePath,
    names.map(dataSource => ({ dataSource, fieldName: args.fieldName!, fieldAlias: args.fieldAlias, tags })),
    db ? (table, field) => indexedTableHasField(db, table, field) : undefined,
  );
}
