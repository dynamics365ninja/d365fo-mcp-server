/**
 * Security Artifact Info Tool
 * Retrieve full details for security privileges, duties, and roles including hierarchy chains
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { tryBridgeSecurityArtifact } from '../../bridge/index.js';
import type { AddedGrants } from '../../bridge/bridgeAdapter.js';
import { groupByName } from '../../utils/groupByName.js';
import {
  distinctNames, dutiesOfPrivileges, dutiesOfRoles, type Granted, grantText, privilegesOfDuties, privilegesOfRoles,
  rolesOfDuties, rolesOfPrivileges, subRolesOfRoles,
} from './securityGrants.js';
import { privilegeGrantsText } from './securityEntityGrants.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';

const SecurityArtifactInfoArgsSchema = z.object({
  name: z.string().describe('Name of the security privilege, duty, or role'),
  artifactType: z.enum(['privilege', 'duty', 'role']).describe('Type of security artifact'),
  includeChain: z.boolean().optional().default(true).describe('Walk the full hierarchy (role→duties→privileges→entry points)'),
});

/** Symbol type backing each artifactType. */
const SYMBOL_TYPE = {
  privilege: 'security-privilege',
  duty: 'security-duty',
  role: 'security-role',
} as const;

export async function securityArtifactInfoTool(
  request: CallToolRequest,
  context: XppServerContext,
): Promise<{ content: { type: string; text: string }[]; isError?: boolean }> {
  try {
    const args = SecurityArtifactInfoArgsSchema.parse(request.params.arguments);

    // Resolve the caller's casing to the canonical AOT name before anything else
    // (#686) — the bridge matches by exact name too, so canonicalizing here fixes
    // the bridge path as well as the SQLite fallback below.
    let name = args.name;
    try {
      name = canonicalSymbolName(
        context.symbolIndex.getReadDb(), args.name, [SYMBOL_TYPE[args.artifactType]],
      ) ?? args.name;
    } catch { /* DB not available — bridge may still resolve it */ }

    // Bridge fast-path (C# IMetadataProvider)
    const bridgeResult = await tryBridgeSecurityArtifact(
      context.bridge, name, args.artifactType,
      () => grantsTheBridgeLacks(context.symbolIndex.getReadDb(), name, args.artifactType, args.includeChain ?? true),
    );
    const withGrants = async <T extends { content: { type: string; text: string }[] }>(result: T): Promise<T> => {
      if (args.artifactType !== 'privilege') return result;
      let text = '';
      try { text = await privilegeGrantsText(context.symbolIndex.getReadDb(), name); } catch { /* no index */ }
      return text ? { ...result, content: [{ ...result.content[0], text: result.content[0].text + text }] } : result;
    };
    if (bridgeResult) return await withGrants(bridgeResult);

    // Fallback: SQLite index
    const rdb = context.symbolIndex.getReadDb();

    if (args.artifactType === 'privilege') {
      return await withGrants(getPrivilegeInfo(rdb, name));
    } else if (args.artifactType === 'duty') {
      return getDutyInfo(rdb, name, args.includeChain ?? true);
    } else {
      return getRoleInfo(rdb, name, args.includeChain ?? true);
    }
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error getting security artifact info: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}

/**
 * The bridge reads the duty or role itself, not its extensions, and for a privilege it does
 * not look at roles at all.
 */
function grantsTheBridgeLacks(db: any, name: string, artifactType: 'privilege' | 'duty' | 'role', includeChain: boolean): AddedGrants {
  const all = (grants: Map<string, Granted[]>) => grants.get(name) ?? [];
  const added = (grants: Map<string, Granted[]>) => all(grants).filter(g => g.extensions.length > 0);
  const named = (grants: Granted[]) => grants.map(g => ({ name: g.name, text: grantText(g) }));
  const chain = includeChain ? chainBelow(db, name, artifactType) : undefined;
  switch (artifactType) {
    case 'privilege':
      return {
        privileges: [],
        duties: named(added(dutiesOfPrivileges(db, [name]))),
        roles: named(all(rolesOfPrivileges(db, [name]))),
      };
    case 'duty':
      return {
        privileges: named(added(privilegesOfDuties(db, [name]))),
        duties: [],
        roles: named(added(rolesOfDuties(db, [name]))),
        chain,
      };
    case 'role':
      return {
        privileges: named(added(privilegesOfRoles(db, [name]))),
        duties: named(added(dutiesOfRoles(db, [name]))),
        roles: [],
        chain,
      };
  }
}

/** What a duty's or role's own list leads to, by lower-case name: its privileges, or their entry points. */
function chainBelow(db: any, name: string, artifactType: 'privilege' | 'duty' | 'role'): Map<string, string> {
  const out = new Map<string, string>();
  if (artifactType === 'privilege') return out;
  const short = (items: string[]) => `${items.slice(0, 5).join(', ')}${items.length > 5 ? ` (+${items.length - 5} more)` : ''}`;
  if (artifactType === 'role') {
    for (const [duty, privileges] of privilegesOfDuties(db, (dutiesOfRoles(db, [name]).get(name) ?? []).map(d => d.name))) {
      if (privileges.length > 0) out.set(duty.toLowerCase(), `${privileges.length} privilege(s): ${short(privileges.map(grantText))}`);
    }
  }
  const direct = (artifactType === 'role' ? privilegesOfRoles : privilegesOfDuties)(db, [name]).get(name) ?? [];
  if (direct.length === 0) return out;
  const names = direct.map(p => p.name);
  const entries = db.prepare(
    `SELECT privilege_name, entry_point_name, access_level FROM security_privilege_entries
     WHERE privilege_name IN (${names.map(() => '?').join(',')}) ORDER BY privilege_name, entry_point_name`,
  ).all(...names) as any[];
  for (const [privilege, points] of groupByName(names, entries, e => e.privilege_name, e => `${e.entry_point_name}[${String(e.access_level ?? '?').replace(/:Allow/g, '')}]`)) {
    if (points.length > 0) out.set(privilege.toLowerCase(), `${points.length} entry point(s): ${short(points)}`);
  }
  return out;
}

function getPrivilegeInfo(db: any, name: string) {
  const symbol = db.prepare(
    `SELECT name, description, signature, model, file_path FROM symbols WHERE name = ? AND type = 'security-privilege' LIMIT 1`
  ).get(name) as any;

  if (!symbol) {
    return {
      content: [{ type: 'text', text: `Security privilege not found: ${name}\n\nTip: Run extract-metadata and build-database to index security objects.` }],
      isError: true,
    };
  }

  const entryPoints = db.prepare(
    `SELECT entry_point_name, object_type, access_level FROM security_privilege_entries WHERE privilege_name = ? ORDER BY entry_point_name`
  ).all(name) as any[];

  const duties = dutiesOfPrivileges(db, [name]).get(name) ?? [];

  let output = `SecurityPrivilege: ${symbol.name}\n`;
  if (symbol.description) output += `Label: ${symbol.description}\n`;
  output += `Model: ${symbol.model}\n`;

  if (entryPoints.length > 0) {
    output += `\nEntry Points (${entryPoints.length}):\n`;
    for (const ep of entryPoints) {
      output += `  ✓ ${ep.entry_point_name} [${ep.object_type}]  → ${ep.access_level} access\n`;
    }
  } else {
    output += `\nEntry Points: none indexed\n`;
  }

  if (duties.length > 0) {
    output += `\nUsed in Duties (${duties.length}):\n`;
    output += `  ${duties.map(grantText).join(', ')}\n`;
  }

  const roles = rolesOfPrivileges(db, [name]).get(name) ?? [];
  if (roles.length > 0) {
    output += `\nDirectly in Roles (${roles.length}):\n`;
    output += `  ${roles.map(grantText).join(', ')}\n`;
  }

  return { content: [{ type: 'text', text: output }] };
}

function getDutyInfo(db: any, name: string, includeChain: boolean) {
  const symbol = db.prepare(
    `SELECT name, description, signature, model FROM symbols WHERE name = ? AND type = 'security-duty' LIMIT 1`
  ).get(name) as any;

  if (!symbol) {
    return {
      content: [{ type: 'text', text: `Security duty not found: ${name}` }],
      isError: true,
    };
  }

  const privileges = privilegesOfDuties(db, [name]).get(name) ?? [];
  const roles = rolesOfDuties(db, [name]).get(name) ?? [];

  let output = `SecurityDuty: ${symbol.name}\n`;
  if (symbol.description) output += `Label: ${symbol.description}\n`;
  output += `Model: ${symbol.model}\n`;

  if (privileges.length > 0) {
    output += `\nPrivileges (${privileges.length}):\n`;

    if (includeChain) {
      // Batched query — fetch all entry points for all privileges in one query
      const privNames = privileges.map(p => p.name);
      const ph = privNames.map(() => '?').join(',');
      const allEps = db.prepare(
        `SELECT privilege_name, entry_point_name, object_type, access_level
         FROM security_privilege_entries WHERE privilege_name IN (${ph})
         ORDER BY privilege_name, entry_point_name`
      ).all(...privNames) as any[];

      const epsByPriv = groupByName(privNames, allEps, ep => ep.privilege_name, ep => ep);

      for (const priv of privileges) {
        const eps = epsByPriv.get(priv.name) || [];
        output += `  • ${grantText(priv)}`;
        if (eps.length > 0) {
          output += ` (${eps.length} entry points: ${eps.slice(0, 3).map((ep: any) => `${ep.entry_point_name}[${ep.access_level}]`).join(', ')}${eps.length > 3 ? '...' : ''})`;
        }
        output += '\n';
      }
    } else {
      for (const priv of privileges) {
        output += `  • ${grantText(priv)}\n`;
      }
    }
  } else {
    // #34: same honesty rule as roles — absence of rows is absence of data.
    output += `\nPrivileges: NO DATA — no privileges in the security_grants index for ` +
      `"${symbol.name}". Feed it with update_symbol_index(filePath=<AxSecurityDuty xml>) or a full ` +
      `index build; an unindexed duty is indistinguishable from an empty one here.\n`;
  }

  if (roles.length > 0) {
    output += `\nAssigned to Roles (${roles.length}):\n`;
    output += `  ${roles.map(grantText).join(', ')}\n`;
  }

  return { content: [{ type: 'text', text: output }] };
}

function getRoleInfo(db: any, name: string, includeChain: boolean) {
  const symbol = db.prepare(
    `SELECT name, description, signature, model FROM symbols WHERE name = ? AND type = 'security-role' LIMIT 1`
  ).get(name) as any;

  if (!symbol) {
    return {
      content: [{ type: 'text', text: `Security role not found: ${name}` }],
      isError: true,
    };
  }

  const duties = dutiesOfRoles(db, [name]).get(name) ?? [];
  const privileges = privilegesOfRoles(db, [name]).get(name) ?? [];
  const subRoles = subRolesOfRoles(db, [name]).get(name) ?? [];
  const privsByDuty = includeChain ? privilegesOfDuties(db, duties.map(d => d.name)) : new Map<string, Granted[]>();

  let output = `SecurityRole: ${symbol.name}\n`;
  if (symbol.description) output += `Description: ${symbol.description}\n`;
  output += `Model: ${symbol.model}\n`;

  if (duties.length > 0) {
    output += `\nDuties (${duties.length}):\n`;

    if (includeChain) {
      for (const duty of duties) {
        const privs = privsByDuty.get(duty.name) || [];
        output += `  • ${grantText(duty)}`;
        if (privs.length > 0) {
          output += ` → ${privs.length} privilege(s): ${privs.slice(0, 3).map(grantText).join(', ')}${privs.length > 3 ? '...' : ''}`;
        }
        output += '\n';
      }
    } else {
      for (const duty of duties) {
        output += `  • ${grantText(duty)}\n`;
      }
    }
  } else if ([...privileges, ...subRoles].some(g => g.extensions.length === 0)) {
    // The role's own rows show that it was indexed, so it has no duties. An extension's do not.
    output += `\nDuties: none\n`;
  } else {
    // #34: "none indexed" read as "this role has no duties", which is a claim this
    // tool cannot make — security_grants is populated only when the role XML
    // was parsed by a full build or by update_symbol_index. Say what is actually known.
    output += `\nDuties: NO DATA — this server has no duties in its security_grants index for ` +
      `"${symbol.name}".\n` +
      `  This does NOT mean the role has no duties. The table is fed by a full index build or by ` +
      `update_symbol_index(filePath=<AxSecurityRole xml>); a role that was never indexed looks ` +
      `identical to an empty one here.\n` +
      `  To verify: run update_symbol_index on the role's .xml and retry, or read the ` +
      `<Duties> element of the file directly.\n`;
  }

  if (privileges.length > 0) {
    output += `\nDirect Privileges (${privileges.length}):\n`;
    for (const privilege of privileges) output += `  • ${grantText(privilege)}\n`;
  }
  if (subRoles.length > 0) {
    output += `\nSub-Roles (${subRoles.length}):\n`;
    for (const role of subRoles) output += `  • ${role.name}\n`;
  }
  if (includeChain) {
    // Count total entry points across the privileges of the duties and of the role itself
    const allPrivNames = distinctNames([...[...privsByDuty.values()].flat(), ...privileges]);
    if (allPrivNames.length > 0) {
      const ph2 = allPrivNames.map(() => '?').join(',');
      const epCount = (db.prepare(
        `SELECT COUNT(*) as cnt FROM security_privilege_entries
         WHERE privilege_name IN (${ph2})`
      ).get(...allPrivNames) as any)?.cnt ?? 0;
      output += `\nTotal entry points covered: ${epCount}\n`;
    }
  }

  return { content: [{ type: 'text', text: output }] };
}
