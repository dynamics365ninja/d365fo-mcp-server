/**
 * FTS5 indexes a whole X++ identifier as one token. A second index of overlapping
 * three-character sequences finds fragments inside it. Only row IDs are needed:
 * the existing LIKE predicates on symbols decide literal matches and ordering.
 *
 * Publish the backfill and triggers together. Readers see either the old schema
 * or the complete index, including when the background builder is interrupted.
 * These triggers are independent of symbols_fts so SKIP_FTS can't leave a gap.
 */
export const BUILD_NAME_INDEX = `
  CREATE VIRTUAL TABLE IF NOT EXISTS symbols_name_fts USING fts5(
    name, tokenize='trigram', detail=none, columnsize=0, content='symbols', content_rowid='id'
  );
  INSERT INTO symbols_name_fts(symbols_name_fts) VALUES('rebuild');
  CREATE TRIGGER IF NOT EXISTS symbols_name_ai AFTER INSERT ON symbols BEGIN
    INSERT INTO symbols_name_fts(rowid, name) VALUES (new.id, new.name);
  END;
  CREATE TRIGGER IF NOT EXISTS symbols_name_ad AFTER DELETE ON symbols BEGIN
    INSERT INTO symbols_name_fts(symbols_name_fts, rowid, name) VALUES ('delete', old.id, old.name);
  END;
  CREATE TRIGGER IF NOT EXISTS symbols_name_au AFTER UPDATE OF id, name ON symbols BEGIN
    INSERT INTO symbols_name_fts(symbols_name_fts, rowid, name) VALUES ('delete', old.id, old.name);
    INSERT INTO symbols_name_fts(rowid, name) VALUES (new.id, new.name);
  END;
`;

// A repair that copied just the tables has no triggers and needs a backfill too.
export const NAME_INDEX_READY = `
  SELECT count(*) FROM sqlite_master
  WHERE name IN ('symbols_name_fts', 'symbols_name_ai', 'symbols_name_ad', 'symbols_name_au')
  HAVING count(*) = 4
`;

/**
 * detail=none stores no positions, so each MATCH phrase must be one trigram.
 * Use a bounded sample of triples per term, including the tail. A literal hit
 * must contain every one of these, but they can occur out of order, with gaps
 * or repeated. The escaped LIKE checks are still required before LIMIT.
 */
export function nameTrigrams(terms: string[]): string {
  const grams = new Set<string>();
  for (const term of terms) {
    if (term.includes('\0')) return '';
    const chars = Array.from(term);
    if (chars.length < 3) continue;
    for (let i = 0; i < Math.min(21, chars.length - 2); i += 3) {
      grams.add(chars.slice(i, i + 3).join(''));
    }
    grams.add(chars.slice(-3).join(''));
  }
  return [...grams].map(g => `"${g.replace(/"/g, '""')}"`).join(' ');
}
