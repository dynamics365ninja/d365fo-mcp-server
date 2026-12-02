/**
 * Top-level table properties that name an index (`PrimaryIndex`, `ClusteredIndex`,
 * `ReplacementKey`) and are left dangling when that index is removed.
 *
 * The bridge's remove-index drops the `<AxTableIndex>` but not these references, so the
 * next build fails ("index not found") or the table keeps naming an index that is gone.
 * The default for all three is expressed by ABSENCE, so the reference is cut.
 */
const ROLES = ['PrimaryIndex', 'ClusteredIndex', 'ReplacementKey'] as const;

export interface RemovedIndexRoleCleanup {
  xml: string;
  /** The properties that named the index and were removed. */
  cleared: string[];
}

export function clearRemovedIndexRoles(xml: string, indexName: string): RemovedIndexRoleCleanup | null {
  const wanted = indexName.trim().toLowerCase();
  if (!wanted || !/<AxTable[\s>]/.test(xml)) return null;
  let out = xml;
  const cleared: string[] = [];
  for (const role of ROLES) {
    // A single-line element on its own line: <Role>Name</Role>
    const re = new RegExp(`(\r?\n)[ \t]*<${role}>([^<]*)</${role}>[ \t]*(?=\r?\n)`);
    const m = re.exec(out);
    if (m && m[2].trim().toLowerCase() === wanted) {
      out = out.slice(0, m.index) + out.slice(m.index + m[0].length);
      cleared.push(role);
    }
  }
  return cleared.length > 0 ? { xml: out, cleared } : null;
}
