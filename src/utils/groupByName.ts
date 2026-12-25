/**
 * Group rows by the X++ name they refer to, ignoring case.
 *
 * The name columns of the reference tables ignore case (metadata/referenceTables.ts), a
 * JavaScript Map does not. The result is keyed by the spellings in `names`; a name given in
 * two spellings has its rows under both. Names without rows have no entry.
 */
export function groupByName<R, V>(
  names: readonly string[],
  rows: readonly R[],
  nameOf: (row: R) => string,
  toValue: (row: R) => V,
): Map<string, V[]> {
  const byLower = new Map<string, V[]>();
  for (const row of rows) {
    const key = nameOf(row).toLowerCase();
    const values = byLower.get(key);
    if (values) values.push(toValue(row));
    else byLower.set(key, [toValue(row)]);
  }
  const result = new Map<string, V[]>();
  for (const name of names) {
    const values = byLower.get(name.toLowerCase());
    if (values) result.set(name, values);
  }
  return result;
}
