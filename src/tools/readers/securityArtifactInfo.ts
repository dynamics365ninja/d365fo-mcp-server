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
import { dutiesOfPrivileges, dutiesOfRoles, type Granted, grantText, privilegesOfDuties, rolesOfDuties } from './securityGrants.js';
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
      context.bridge, name, args.artifactType, args.includeChain ?? true,
      () => grantsFromExtensions(context.symbolIndex.getReadDb(), name, args.artifactType),
    );
    if (bridgeResult) return bridgeResult;

    // Fallback: SQLite index
    const rdb = context.symbolIndex.getReadDb();

    if (args.artifactType === 'privilege') {
      return getPrivilegeInfo(rdb, name, args.includeChain ?? true);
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

/** The grants the bridge does not see: it reads the duty or role itself, not its extensions. */
function grantsFromExtensions(db: any, name: string, artifactType: 'privilege' | 'duty' | 'role'): AddedGrants {
  const added = (grants: Map<string, Granted[]>) =>
    (grants.get(name) ?? []).filter(g => g.extensions.length > 0).map(g => ({ name: g.name, text: grantText(g) }));
  return {
    privileges: artifactType === 'duty' ? added(privilegesOfDuties(db, [name])) : [],
    duties: artifactType === 'privilege' ? added(dutiesOfPrivileges(db, [name]))
      : artifactType === 'role' ? added(dutiesOfRoles(db, [name])) : [],
    roles: artifactType === 'duty' ? added(rolesOfDuties(db, [name])) : [],
  };
}

function getPrivilegeInfo(db: any, name: string, _includeChain: boolean) {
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
    output += `\nPrivileges: NO DATA — no rows in the security_duty_privileges index for ` +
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

  let output = `SecurityRole: ${symbol.name}\n`;
  if (symbol.description) output += `Description: ${symbol.description}\n`;
  output += `Model: ${symbol.model}\n`;

  if (duties.length > 0) {
    output += `\nDuties (${duties.length}):\n`;

    if (includeChain) {
      // Batched query — fetch all privileges for all duties in one query
      const privsByDuty = privilegesOfDuties(db, duties.map(d => d.name));

      for (const duty of duties) {
        const privs = privsByDuty.get(duty.name) || [];
        output += `  • ${grantText(duty)}`;
        if (privs.length > 0) {
          output += ` → ${privs.length} privilege(s): ${privs.slice(0, 3).map(grantText).join(', ')}${privs.length > 3 ? '...' : ''}`;
        }
        output += '\n';
      }

      // Count total entry points across all duties' privileges
      const allPrivNames = [...new Set([...privsByDuty.values()].flat().map(p => p.name))];
      if (allPrivNames.length > 0) {
        const ph2 = allPrivNames.map(() => '?').join(',');
        const epCount = (db.prepare(
          `SELECT COUNT(*) as cnt FROM security_privilege_entries
           WHERE privilege_name IN (${ph2})`
        ).get(...allPrivNames) as any)?.cnt ?? 0;
        output += `\nTotal entry points covered: ${epCount}\n`;
      }
    } else {
      for (const duty of duties) {
        output += `  • ${grantText(duty)}\n`;
      }
    }
  } else {
    // #34: "none indexed" read as "this role has no duties", which is a claim this
    // tool cannot make — security_role_duties is populated only when the role XML
    // was parsed by a full build or by update_symbol_index. Say what is actually known.
    output += `\nDuties: NO DATA — this server has no rows in its security_role_duties index for ` +
      `"${symbol.name}".\n` +
      `  This does NOT mean the role has no duties. The table is fed by a full index build or by ` +
      `update_symbol_index(filePath=<AxSecurityRole xml>); a role that was never indexed looks ` +
      `identical to an empty one here.\n` +
      `  To verify: run update_symbol_index on the role's .xml and retry, or read the ` +
      `<Duties> element of the file directly.\n`;
  }

  return { content: [{ type: 'text', text: output }] };
}
