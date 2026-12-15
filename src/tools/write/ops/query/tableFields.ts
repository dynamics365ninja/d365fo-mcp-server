/**
 * The fields of a query data source's table or view, read from its XML on disk.
 *
 * The query-extension operations check every field against the index
 * (indexedTableFieldStatus). An index that lists no columns of the table (a
 * write-only companion, an index not built yet) cannot judge, so they read the
 * object and its extensions here instead of writing an unknown field, which only
 * fails at build.
 */

import * as fs from 'fs/promises';
import { Parser } from '../../../../utils/xml.js';
import { findBaseObjectXml } from '../../../../utils/baseObjectXml.js';
import { findAotFilesInAllPackages } from '../../../../utils/objectFileLookup.js';
import { SYSTEM_FIELDS } from '../../queryFieldOp.js';

const asArray = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);

async function parse(xml: string): Promise<any> {
  return new Parser({ explicitArray: false, mergeAttrs: true, trim: true }).parseStringPromise(xml);
}

/** Names under <Fields>, whatever the element type (AxTableField, AxViewField). */
function fieldNames(obj: any): string[] {
  const fields = obj?.Fields;
  if (!fields || typeof fields !== 'object') return [];
  return Object.values(fields).flatMap(v => asArray(v)).map(f => String(f?.Name ?? '')).filter(Boolean);
}

const KINDS = [
  { type: 'table', folder: 'AxTable', root: 'AxTable', extFolder: 'AxTableExtension', extRoot: 'AxTableExtension' },
  { type: 'view', folder: 'AxView', root: 'AxView', extFolder: 'AxViewExtension', extRoot: 'AxViewExtension' },
] as const;

async function readObject(type: string, folder: string, name: string, symbolIndex: unknown): Promise<string | null> {
  const found = await findBaseObjectXml(type, name, symbolIndex).catch(() => null);
  if (found) return found;
  const fileName = `${name.toLowerCase()}.xml`;
  const [file] = await findAotFilesInAllPackages(folder, n => n.toLowerCase() === fileName).catch(() => []);
  return file ? fs.readFile(file, 'utf-8').catch(() => null) : null;
}

/**
 * Lower-case field names of `name` (a table, else a view) plus those its extensions
 * add and the system fields; null when the answer would be a guess: the object is
 * not found or unreadable, it extends another table (inherited columns), or an
 * extension of it cannot be read.
 */
export async function tableFieldsOnDisk(name: string, symbolIndex: unknown): Promise<Set<string> | null> {
  try {
    for (const kind of KINDS) {
      const xml = await readObject(kind.type, kind.folder, name, symbolIndex);
      if (!xml) continue;
      const obj = (await parse(xml))?.[kind.root];
      if (!obj || obj.Extends) return null;
      const names = new Set([...SYSTEM_FIELDS, ...fieldNames(obj).map(n => n.toLowerCase())]);
      const prefix = `${name.toLowerCase()}.`;
      const files = await findAotFilesInAllPackages(
        kind.extFolder, n => n.toLowerCase().startsWith(prefix) && n.toLowerCase().endsWith('.xml'),
      );
      for (const file of files) {
        const ext = (await parse(await fs.readFile(file, 'utf-8')))?.[kind.extRoot];
        if (!ext) return null;
        for (const n of fieldNames(ext)) names.add(n.toLowerCase());
      }
      return names;
    }
    return null;
  } catch {
    return null;
  }
}
