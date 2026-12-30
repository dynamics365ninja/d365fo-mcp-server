/** Rows that share the reply with those of the cross-reference database. */
export const MAX_ROW_CHARS = 5000;

/** The first rows, by `limit` and size, and a sentence for the rest. `what`: "reports". */
export function fitRows(
  all: string[],
  limit: number,
  what: string,
  maxChars = MAX_ROW_CHARS,
): { rows: string[]; more: string } {
  const rows: string[] = [];
  let size = 0;
  for (const row of all.slice(0, limit)) {
    size += row.length + 1;
    if (size > maxChars) return { rows, more: `\n_The other ${what} do not fit in the reply._\n` };
    rows.push(row);
  }
  return { rows, more: rows.length < all.length ? `\n_Raise \`limit\` to see the other ${what}._\n` : '' };
}

/** "3" or "3 of 12" */
export const shownOf = (shown: number, total: number): string => (shown < total ? `${shown} of ${total}` : `${total}`);
