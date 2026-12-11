/**
 * Included columns on a table index: read and rewrite the <Fields> of one <AxTableIndex>.
 *
 * An index field with <IncludedColumn>Yes</IncludedColumn> is a covering column. SQL Server
 * stores it in the index leaf (`INCLUDE (...)`) but does not key or sort on it. The flag sits
 * right after <DataField> in the same <AxTableIndexField>; nothing else about the index
 * changes. Shipped example (ApplicationSuite, AccountingSourceExplorerSubledgerIDTmp, index
 * SubledgerJournalEntry): one key field followed by four included ones.
 *
 * In the shipped tables an index field carries only <DataField>, <IncludedColumn> and, rarely,
 * <Optional>. No shipped index has ONLY included columns, and none of them is a table's
 * ClusteredIndex — SQL Server rejects INCLUDE on a clustered index — so both are refused here.
 *
 * Pure: every byte outside the rewritten <Fields> element is left as it was, so the index keeps
 * its position in <Indexes>, its other properties and the table's PrimaryIndex / ClusteredIndex /
 * ReplacementKey references to it.
 */

import { escapeXml } from './xmlEscape.js';

export interface IndexFieldSpec {
  fieldName: string;
  includedColumn: boolean;
}

export interface IndexBlock {
  start: number;
  end: number;
  block: string;
}

export type RewriteIndexFieldsResult =
  | {
      kind: 'rewritten';
      xml: string;
      /** False when the index already had exactly these fields and flags. */
      changed: boolean;
      keys: string[];
      included: string[];
      /** Fields the index did not have before. */
      added: string[];
      /** Fields the index had and no longer has. */
      removed: string[];
    }
  | { kind: 'refused'; message: string };

const nameOf = (block: string): string => /<Name>\s*([^<]*?)\s*<\/Name>/.exec(block)?.[1] ?? '';

/** The <AxTableIndex> whose <Name> is `indexName` (case-insensitive), or null. */
export function findIndexBlock(xml: string, indexName: string): IndexBlock | null {
  const want = indexName.trim().toLowerCase();
  for (const m of xml.matchAll(/<AxTableIndex>[\s\S]*?<\/AxTableIndex>/g)) {
    if (nameOf(m[0]).toLowerCase() === want) {
      return { start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, block: m[0] };
    }
  }
  return null;
}

/** The fields of one <AxTableIndex> block, in file order, with their IncludedColumn flag. */
export function readIndexFields(block: string): IndexFieldSpec[] {
  return [...block.matchAll(/<AxTableIndexField>[\s\S]*?<\/AxTableIndexField>/g)].map(m => ({
    fieldName: /<DataField>\s*([^<]*?)\s*<\/DataField>/.exec(m[0])?.[1] ?? '',
    includedColumn: /<IncludedColumn>\s*Yes\s*<\/IncludedColumn>/i.test(m[0]),
  }));
}

/** Whether the table (or a table extension's property modifications) names `indexName` as its ClusteredIndex. */
export function isClusteredIndex(xml: string, indexName: string): boolean {
  const want = indexName.trim().toLowerCase();
  const direct = /<ClusteredIndex>\s*([^<]*?)\s*<\/ClusteredIndex>/.exec(xml)?.[1];
  if (direct?.toLowerCase() === want) return true;
  for (const m of xml.matchAll(/<AxPropertyModification>[\s\S]*?<\/AxPropertyModification>/g)) {
    if (nameOf(m[0]) === 'ClusteredIndex' && (/<Value>\s*([^<]*?)\s*<\/Value>/.exec(m[0])?.[1] ?? '').toLowerCase() === want) {
      return true;
    }
  }
  return false;
}

/** Set or clear <IncludedColumn> on one existing <AxTableIndexField>, keeping everything else in it. */
function withIncludedFlag(fieldBlock: string, included: boolean): string {
  const cleared = fieldBlock.replace(/\r?\n[ \t]*<IncludedColumn>[^<]*<\/IncludedColumn>/g, '');
  if (!included) return cleared;
  return cleared.replace(
    /(\r?\n)([ \t]*)(<DataField>[^<]*<\/DataField>)/,
    (_all, nl: string, indent: string, dataField: string) =>
      `${nl}${indent}${dataField}${nl}${indent}<IncludedColumn>Yes</IncludedColumn>`,
  );
}

/**
 * Rewrite the <Fields> of index `indexName` to exactly `fields`: the key fields first, in the
 * caller's order, then the included columns. A field the index already has keeps its own
 * <AxTableIndexField> (only its IncludedColumn flag changes); a new one is appended in the
 * serializer's shape; one the caller left out is removed.
 */
export function rewriteIndexFields(xml: string, indexName: string, fields: IndexFieldSpec[]): RewriteIndexFieldsResult {
  const keys = fields.filter(f => !f.includedColumn);
  const included = fields.filter(f => f.includedColumn);
  if (keys.length === 0) {
    return {
      kind: 'refused',
      message:
        `Index '${indexName}' would have only included columns. An index needs at least one key field ` +
        `(includedColumn omitted or false); included columns are stored alongside the keys, not sorted on.`,
    };
  }
  const seen = new Set<string>();
  for (const f of fields) {
    const k = f.fieldName.toLowerCase();
    if (seen.has(k)) return { kind: 'refused', message: `Field '${f.fieldName}' is listed twice in index '${indexName}'.` };
    seen.add(k);
  }
  const hit = findIndexBlock(xml, indexName);
  if (!hit) return { kind: 'refused', message: `Index '${indexName}' not found — add it first (add-index).` };
  if (included.length > 0 && isClusteredIndex(xml, indexName)) {
    return {
      kind: 'refused',
      message:
        `Index '${indexName}' is the table's ClusteredIndex, and SQL Server does not allow included columns on a ` +
        `clustered index (no shipped table has one). Put the included columns on a non-clustered index.`,
    };
  }

  const fieldsRe = /([ \t]*)<Fields\s*\/>|([ \t]*)<Fields>[\s\S]*?<\/Fields>/;
  const fm = fieldsRe.exec(hit.block);
  if (!fm) return { kind: 'refused', message: `Index '${indexName}' has no <Fields> element — nothing was written.` };
  const indent = fm[1] ?? fm[2] ?? '\t\t\t';
  const nl = hit.block.includes('\r\n') ? '\r\n' : '\n';

  const existing = new Map<string, string>();
  for (const m of hit.block.matchAll(/<AxTableIndexField>[\s\S]*?<\/AxTableIndexField>/g)) {
    const name = /<DataField>\s*([^<]*?)\s*<\/DataField>/.exec(m[0])?.[1];
    if (name) existing.set(name.toLowerCase(), m[0]);
  }
  const before = readIndexFields(hit.block);

  const itemIndent = `${indent}\t`;
  const items = [...keys, ...included].map(f => {
    const own = existing.get(f.fieldName.toLowerCase());
    if (own) return itemIndent + withIncludedFlag(own, f.includedColumn);
    return (
      `${itemIndent}<AxTableIndexField>${nl}` +
      `${itemIndent}\t<DataField>${escapeXml(f.fieldName)}</DataField>${nl}` +
      (f.includedColumn ? `${itemIndent}\t<IncludedColumn>Yes</IncludedColumn>${nl}` : '') +
      `${itemIndent}</AxTableIndexField>`
    );
  });
  const newFields = `${indent}<Fields>${nl}${items.join(nl)}${nl}${indent}</Fields>`;
  const newBlock = hit.block.slice(0, fm.index) + newFields + hit.block.slice(fm.index + fm[0].length);
  const out = xml.slice(0, hit.start) + newBlock + xml.slice(hit.end);

  const had = new Set(before.map(f => f.fieldName.toLowerCase()));
  return {
    kind: 'rewritten',
    xml: out,
    changed: out !== xml,
    keys: keys.map(f => f.fieldName),
    included: included.map(f => f.fieldName),
    added: fields.filter(f => !had.has(f.fieldName.toLowerCase())).map(f => f.fieldName),
    removed: before.filter(f => !seen.has(f.fieldName.toLowerCase())).map(f => f.fieldName),
  };
}
