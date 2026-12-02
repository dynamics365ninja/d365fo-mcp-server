/**
 * After add-relation: a field the new relation constrains whose EDT carries its own
 * relation gets IgnoreEDTRelation=Yes. Without it xppbp reports the EDT relation as not
 * migrated (BPErrorEDTNotMigrated, BPUpgradeMetadataEDTRelation) on a table that does
 * relate the field — the create path already writes it (tableBpDefaults.ts).
 *
 * Best-effort: any failure returns '' and leaves the relation that was just added alone.
 */

import * as fs from 'fs/promises';
import { withFileLock, writeFileAtomic } from '../../utils/atomicFileWrite.js';
import { normalizeD365Xml } from '../../utils/d365XmlNormalizer.js';
import { resolveEdtRelations } from '../xml/edtRelationResolver.js';
import { isOwnKeyEdtRelation } from '../xml/tableBpDefaults.js';
import { upsertTableFieldProperty } from '../xml/tableFieldPropertyEdit.js';

export function ignoreEdtRelationOnConstrainedFields(
  filePath: string,
  fields: readonly string[],
  db: unknown,
): Promise<string> {
  return withFileLock(filePath, async () => {
    try {
      if (!db || fields.length === 0) return '';
      const raw = await fs.readFile(filePath, 'utf-8');
      let xml = raw.replace(/^﻿/, '').replace(/\r\n/g, '\n');
      if (!/<AxTable[\s>]/.test(xml)) return '';
      const table = /^\t<Name>\s*([^<]+?)\s*<\/Name>/m.exec(xml)?.[1] ?? '';
      const edtOf = new Map<string, string>();
      for (const name of new Set(fields)) {
        const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const block = new RegExp(
          `<AxTableField\\b[^>]*>(?:(?!</AxTableField)[\\s\\S])*?<Name>${esc}</Name>((?:(?!</AxTableField)[\\s\\S])*)</AxTableField`,
          'i',
        ).exec(xml)?.[1];
        const edt = block ? /<ExtendedDataType>\s*([^<]+?)\s*<\/ExtendedDataType>/.exec(block)?.[1] : undefined;
        if (edt && !/<IgnoreEDTRelation>\s*Yes/i.test(block!)) edtOf.set(name, edt);
      }
      if (edtOf.size === 0) return '';
      const targets = await resolveEdtRelations([...new Set(edtOf.values())], db);
      const done: string[] = [];
      for (const [field, edt] of edtOf) {
        const target = targets[edt];
        if (!target || isOwnKeyEdtRelation(table, field, target)) continue;
        const r = upsertTableFieldProperty(xml, field, 'IgnoreEDTRelation', 'Yes');
        if (r.ok) { xml = r.xml!; done.push(`${field} (${edt} → ${target.table}.${target.relatedField})`); }
      }
      if (done.length === 0) return '';
      await writeFileAtomic(filePath, normalizeD365Xml(xml));
      return `\n📝 Note: IgnoreEDTRelation=Yes set on ${done.join(', ')}: the EDT carries its own relation, and the ` +
        `relation just added replaces it (otherwise xppbp: BPErrorEDTNotMigrated).`;
    } catch (e) {
      console.error(`[modify_d365fo_file] IgnoreEDTRelation after add-relation skipped: ${e}`);
      return '';
    }
  });
}
