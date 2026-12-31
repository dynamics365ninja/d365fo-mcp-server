/**
 * What a privilege grants besides its entry points: data entities (`DataEntityPermissions`)
 * and tables (`DirectAccessPermissions`). Neither is in the symbol index or in the bridge's
 * answer, so they are read from the privilege's XML.
 */

import { readIndexedXml } from '../../utils/indexedXmlLookup.js';

export interface PrivilegeGrant {
  kind: 'data entity' | 'table';
  name: string;
  /** `Read, Update`: the operations set to Allow. */
  access: string;
}

const SECTIONS = [
  { kind: 'data entity', section: 'DataEntityPermissions', item: '<AxSecurityDataEntityPermission>' },
  { kind: 'table', section: 'DirectAccessPermissions', item: '<AxSecurityDataEntityReference>' },
] as const;

export function privilegeGrants(xml: string): PrivilegeGrant[] {
  const out: PrivilegeGrant[] = [];
  for (const { kind, section, item } of SECTIONS) {
    const from = xml.indexOf(`<${section}>`);
    const to = xml.indexOf(`</${section}>`, from);
    if (from < 0 || to < 0) continue;
    for (const part of xml.slice(from, to).split(item).slice(1)) {
      const name = /<Name>([^<]+)<\/Name>/.exec(part)?.[1];
      if (!name) continue;
      const grant = part.slice(0, Math.max(0, part.indexOf('</Grant>')));
      const access = [...grant.matchAll(/<(\w+)>Allow</g)].map(m => m[1]).join(', ');
      out.push({ kind, name, access: access || 'no operation allowed' });
    }
  }
  return out;
}

/** Lines for the privilege's own reply, or '' when it grants nothing of the kind or cannot be read. */
export async function privilegeGrantsText(db: unknown, privilege: string): Promise<string> {
  const found = await readIndexedXml(db, privilege, ['security-privilege']).catch(() => null);
  const grants = found ? privilegeGrants(found.xml) : [];
  return (['data entity', 'table'] as const).map(kind => {
    const own = grants.filter(g => g.kind === kind);
    if (own.length === 0) return '';
    const title = kind === 'table' ? 'Direct table access' : 'Data entity permissions';
    return `\n${title} (${own.length}):\n${own.map(g => `  ✓ ${g.name}  → ${g.access}\n`).join('')}`;
  }).join('');
}

/** Privileges read for one entity. The 21,000 shipped ones take half a minute from a cold disk. */
const MAX_PRIVILEGES_READ = 300;

/** `CustCustomerV3Entity` → `CustCustomer`: how the names of its privileges begin. */
export const entityStem = (entity: string): string => entity.replace(/(?:V\d+)?(?:Entity)?(?:V\d+)?$/i, '') || entity;

/**
 * The privileges that grant a data entity, among those whose name begins like the entity's.
 * In shipped metadata that finds 89% of the grants, so the reply has to say how it searched.
 */
export async function privilegesOfEntity(
  db: { prepare(sql: string): { all(...p: unknown[]): unknown[] } },
  entity: string,
): Promise<{ privileges: Array<{ name: string; access: string }>; read: number; stem: string; cut: boolean }> {
  const stem = entityStem(entity);
  const upper = stem.slice(0, -1) + String.fromCharCode(stem.charCodeAt(stem.length - 1) + 1);
  const rows = db.prepare(
    `SELECT DISTINCT name FROM symbols WHERE type = 'security-privilege'
       AND name >= ? COLLATE NOCASE AND name < ? COLLATE NOCASE ORDER BY name LIMIT ${MAX_PRIVILEGES_READ + 1}`,
  ).all(stem, upper) as Array<{ name: string }>;
  const names = rows.slice(0, MAX_PRIVILEGES_READ).map(r => r.name);
  const privileges: Array<{ name: string; access: string }> = [];
  let read = 0;
  let next = 0;
  const wanted = entity.toLowerCase();
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < names.length) {
      const name = names[next++];
      const found = await readIndexedXml(db, name, ['security-privilege']).catch(() => null);
      if (!found) continue;
      read++;
      const grant = privilegeGrants(found.xml).find(g => g.kind === 'data entity' && g.name.toLowerCase() === wanted);
      if (grant) privileges.push({ name, access: grant.access });
    }
  }));
  privileges.sort((a, b) => a.name.localeCompare(b.name));
  return { privileges, read, stem, cut: rows.length > names.length };
}
