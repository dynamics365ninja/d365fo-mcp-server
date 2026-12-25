/**
 * index.methodSourceFts (METHOD_SOURCE_FTS): a second full-text index over the complete
 * method source (`symbols.source`), so where-used without a cross-reference database
 * searches whole methods instead of their ten-line preview (`source_snippet`).
 *
 * Off unless set to "true": it grows the database (see docs/CONFIGURATION.md). Kept in
 * its own FTS table so name searches over symbols_fts keep their size and speed. Its own
 * module so scripts can read it without loading the symbol index.
 */
export function methodSourceFtsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.METHOD_SOURCE_FTS === 'true';
}

/** Name of the FTS table over symbols.source. */
export const METHOD_SOURCE_FTS_TABLE = 'symbols_source_fts';

/** _index_meta key written when a build filled the table, so an empty one is not read as "no match". */
export const METHOD_SOURCE_FTS_META = 'method_source_fts_built_at';
