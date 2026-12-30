/** SQLite's own texts for a damaged file, at the start: a path or name in another error can contain "malformed". */
const DAMAGED = /^(database disk image is malformed|malformed database schema)/;

/** True when SQLite reports the database file itself as damaged. index.ts then deletes the file. */
export function isCorruptDatabaseError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  return code === 'SQLITE_CORRUPT' || DAMAGED.test(message ?? '');
}
