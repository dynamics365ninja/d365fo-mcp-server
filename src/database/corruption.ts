/** True when SQLite reports the database file itself as damaged. */
export function isCorruptDatabaseError(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  return code === 'SQLITE_CORRUPT' || !!message?.includes('malformed');
}
