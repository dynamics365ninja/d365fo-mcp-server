/**
 * Run one deferred index build in a write transaction of its own, so a reader sees
 * either nothing or the finished index.
 *
 * `readySql` returns a row once the index is complete. It is checked again here, under
 * the write lock: every server that starts on the same database queues its own build
 * before the first one has committed. CREATE INDEX IF NOT EXISTS is harmless to repeat,
 * but a full-text backfill would run again in full for each of them, holding the lock
 * that everyday writes only wait 5 s for.
 *
 * Shared by the inline build and buildIndexWorker, so both follow the same rule.
 */

import type { Database } from '../database/sqlite.js';

/** @returns false when another connection finished the build first and nothing was done. */
export function runDeferredIndexBuild(db: Database, sql: string, readySql?: string): boolean {
  return db.transaction(
    () => {
      if (readySql && db.prepare(readySql).get()) return false;
      db.exec(sql);
      return true;
    },
    { immediate: true },
  )();
}
