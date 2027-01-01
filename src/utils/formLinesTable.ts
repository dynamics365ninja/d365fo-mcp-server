/**
 * Which table a DetailsTransaction scaffold takes its lines from, when the caller named none.
 *
 * Without a `linesTable` the template made one up — the header name without a trailing
 * "Table", plus "Line" — and nothing checked it. A header called ContosoEvalRentHeader got a
 * lines data source on a table called ContosoEvalRentHeaderLine, an empty lines grid, and a
 * reply that said the form was done; the build then failed on the data source's own table.
 * `generate_object(scaffold:form)` never advertised `linesTable`, so a caller following the
 * documented parameters could not avoid it.
 *
 * The evidence that makes a table THE lines table is a relation from it to the header — it is
 * what the Delayed join of the lines data source runs on, and it is what the table was made
 * for. Names only break a tie between several such tables.
 */

import fs from 'fs';
import path from 'path';
import { lookupSymbolNocase } from './symbolLookup.js';
import { indexedFileRoots } from './indexedFilePath.js';
import { indexedPathIsMissingSync } from './indexedXmlLookup.js';

/** Names a lines table commonly has, for a header table called `header`. */
export function conventionalLinesNames(header: string): string[] {
  const base = header.replace(/(Table|Header)$/i, '');
  const names = [`${base}Line`, `${base}Lines`, `${base}TransLine`, `${base}Trans`, `${header}Line`, `${header}Lines`];
  return [...new Set(names.filter(n => n.toLowerCase() !== header.toLowerCase()))];
}

export type LinesTablePick =
  | { table: string; why: 'only-related' | 'naming' }
  | { table?: undefined; why: 'none' }
  | { table?: undefined; why: 'ambiguous'; candidates: string[] };

/**
 * Choose among the tables related to `header`. One related table is the answer; several are
 * narrowed by the naming convention only when exactly one of them follows it; otherwise the
 * caller is asked, with the candidates.
 */
export function pickLinesTable(header: string, related: readonly string[]): LinesTablePick {
  const seen = new Set<string>();
  const tables = related.filter(name => {
    const key = name.toLowerCase();
    if (key === header.toLowerCase() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (tables.length === 0) return { why: 'none' };
  if (tables.length === 1) return { table: tables[0], why: 'only-related' };
  const conventional = new Set(conventionalLinesNames(header).map(n => n.toLowerCase()));
  const byName = tables.filter(n => conventional.has(n.toLowerCase()));
  if (byName.length === 1) return { table: byName[0], why: 'naming' };
  return { why: 'ambiguous', candidates: [...tables].sort((a, b) => a.localeCompare(b)) };
}

/** A table row of the index whose file is still there (or cannot be judged). */
function indexedTable(db: unknown, name: string, roots: readonly string[]): string | undefined {
  try {
    const row = lookupSymbolNocase(db as any, name, ['table']);
    if (!row) return undefined;
    // table_relations is not cleared when a table is deleted, so a row alone proves nothing.
    if (indexedPathIsMissingSync(row.file_path, roots)) return undefined;
    return row.name;
  } catch {
    return undefined;
  }
}

/**
 * Tables with a relation to `header`: from the index (`table_relations`, filled by a full
 * index) and from the tables of the model being written, read from disk — an incremental
 * index of a table created moments ago does not store its relations, and the lines table of
 * the form's own model is exactly that.
 */
export function findTablesRelatedTo(db: unknown, header: string, modelTableDir?: string): string[] {
  const found = new Map<string, string>();
  const add = (name: string | undefined) => {
    if (name && name.toLowerCase() !== header.toLowerCase()) found.set(name.toLowerCase(), name);
  };

  try {
    const rows = (db as any)
      .prepare('SELECT DISTINCT source_table FROM table_relations WHERE target_table = ?')
      .all(header) as Array<{ source_table: string }>;
    const roots = indexedFileRoots();
    for (const r of rows) add(indexedTable(db, r.source_table, roots));
  } catch {
    /* no relation table in an old database — the disk scan below still answers */
  }

  if (modelTableDir) {
    const needle = `<RelatedTable>${header}</RelatedTable>`.toLowerCase();
    let files: string[] = [];
    try {
      files = fs.readdirSync(modelTableDir).filter(f => f.toLowerCase().endsWith('.xml'));
    } catch {
      files = [];
    }
    for (const file of files) {
      try {
        const xml = fs.readFileSync(path.join(modelTableDir, file), 'utf-8');
        if (!xml.toLowerCase().includes(needle)) continue;
        add(/<Name>\s*([^<]+?)\s*<\/Name>/.exec(xml)?.[1] ?? file.replace(/\.xml$/i, ''));
      } catch {
        /* unreadable file: skip */
      }
    }
  }
  return [...found.values()];
}
