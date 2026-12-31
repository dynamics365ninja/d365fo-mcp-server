/**
 * Security Coverage Info Tool
 * Show what security objects (privileges/duties/roles) cover a given D365FO object
 * by tracing the reverse chain: object → menu items → privileges → duties → roles
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { groupByName } from '../../utils/groupByName.js';
import {
  containingRolesText, distinctNames, dutiesOfPrivileges, type Granted, grantText, type ReadDb, rolesContaining,
  rolesOfDuties, rolesOfPrivileges,
} from './securityGrants.js';
import { privilegesOfEntity } from './securityEntityGrants.js';
import { resolveCoverageSubject } from './securityCoverageSubject.js';

const SecurityCoverageInfoArgsSchema = z.object({
  objectName: z.string().describe('Name of the form, table, class, or menu item to check security coverage for'),
  objectType: z.enum(['form', 'table', 'class', 'menu-item', 'auto']).optional().default('auto')
    .describe('Type of the object (auto=detect from symbol index)'),
});

/**
 * Rendered instead of silence when no OLS policies can be found AND none are
 * indexed at all — an XDS-constrained table would otherwise look identical to an
 * unconstrained one, turning a security question into a false negative (#690).
 */
const OLS_UNKNOWN =
  `Row-level security (OLS): ⚠️ unknown — AxSecurityPolicy objects are not indexed in this database.\n` +
  `  This is NOT the same as "no row-level security": a policy constraining this table would not be visible here.\n` +
  `  Rebuild the metadata database with a current extractor to index security policies.\n\n`;

/**
 * Whether the security_policies table holds any row at all.
 *
 * `LIMIT 1` with no WHERE stops at the first row, so this reads a single page
 * and cannot degrade into the kind of scan #686 documents — it stays O(1)
 * regardless of how many policies are indexed. Throws when the table is absent;
 * callers treat that the same as empty.
 */
function policiesIndexed(db: { prepare(sql: string): { get(...p: unknown[]): unknown } }): boolean {
  return db.prepare('SELECT 1 FROM security_policies LIMIT 1').get() !== undefined;
}

/**
 * Rendered when no menu item was found and the index holds no object of that name:
 * it is misspelled, or its file was never indexed. Neither means "not exposed".
 */
function unknownObjectText(name: string): string {
  return `⚠️ "${name}" is not in the symbol index: coverage unknown, NOT "no menu item".\n` +
    `Search for part of the name to check the spelling. ` +
    `If its XML file exists, run update_symbol_index(filePath="<absolute path>") and ask again.\n`;
}

/** Rendered for an extension of a kind this mode does not trace, e.g. an enum extension. */
function notCoveredText(name: string, kind: string, base: string): string {
  return `Security coverage for: ${name}\n\n` +
    `Not available: this extends the ${kind.replace(/-/g, ' ')} ${base}. ` +
    `Coverage is traced for forms, tables, classes and menu items, and their extensions.\n`;
}

/**
 * Rendered for every other extension. A menu item opens the base object, so "none found"
 * would read as "users cannot reach this". A class extension could have a menu item of its
 * own, so for that kind the reply only says that there is none.
 */
function useBaseObjectText(kind: string, base: string, type: string): string {
  const reason = kind === 'class' ? 'No menu item opens this class extension.' : "Extensions can't have menu items.";
  return `${reason} Use the base object: ${base}${type === 'auto' ? '' : ` (${type})`}.\n`;
}

/**
 * The indexed security chain above a set of entry points (menu items), in four batch
 * queries: entry point → privileges, privilege → duties, duty → roles, privilege → roles.
 * Lists are complete; callers trim them for display. Shared by the coverage
 * tool and the change-set wiring check of verify_d365fo_project.
 */
export function securityChainFromIndex(
  db: ReadDb,
  entryPointNames: string[],
  /** Privileges and duties to follow as well, e.g. ones found on disk but not indexed yet. */
  also: { privileges?: string[]; duties?: string[] } = {},
): {
  privilegesByEntryPoint: Map<string, any[]>;
  dutiesByPrivilege: Map<string, Granted[]>;
  rolesByDuty: Map<string, Granted[]>;
  /** The roles that name the privilege themselves. */
  rolesByPrivilege: Map<string, Granted[]>;
} {
  // X++ names are case-insensitive, and a privilege's ObjectName is not always spelled like
  // the menu item (bicalendarBuilder for BICalendarBuilder). Match without case, key by the
  // caller's spelling. The same goes for the privileges a duty names and the duties a role names.
  const miPH = entryPointNames.map(() => '?').join(',');
  const allPrivEntries = entryPointNames.length === 0 ? [] : db.prepare(
    `SELECT DISTINCT entry_point_name, privilege_name, object_type, access_level
     FROM security_privilege_entries
     WHERE entry_point_name IN (${miPH})
     ORDER BY entry_point_name, privilege_name`
  ).all(...entryPointNames) as any[];
  const privilegesByEntryPoint = groupByName(entryPointNames, allPrivEntries, pe => pe.entry_point_name, pe => pe);

  const allPrivNames = [...new Set([...allPrivEntries.map(pe => pe.privilege_name as string), ...(also.privileges ?? [])])];
  const dutiesByPrivilege = dutiesOfPrivileges(db, allPrivNames);
  const allDutyNames = [...new Set([...[...dutiesByPrivilege.values()].flat().map(d => d.name), ...(also.duties ?? [])])];
  const rolesByDuty = rolesOfDuties(db, allDutyNames);
  const rolesByPrivilege = rolesOfPrivileges(db, allPrivNames);
  return { privilegesByEntryPoint, dutiesByPrivilege, rolesByDuty, rolesByPrivilege };
}

/** Coverage of a data entity: no menu item opens it, a privilege names it. '' when `name` is none. */
async function entityCoverageText(db: any, name: string): Promise<string> {
  let isEntity = false;
  try {
    isEntity = db.prepare("SELECT 1 FROM symbols WHERE name = ? AND type = 'view' AND file_path LIKE '%AxDataEntityView%' LIMIT 1").get(name) !== undefined;
  } catch { /* not known: answered like any other object */ }
  if (!isEntity) return '';
  const { privileges, read, stem, cut } = await privilegesOfEntity(db, name);
  const chain = securityChainFromIndex(db, [], { privileges: privileges.map(p => p.name) });
  let out = `Security coverage for: ${name} (data-entity)\n\n`;
  out += privileges.length === 0 ? 'No privilege found that grants this entity.\n' : `Granted by ${privileges.length} privilege(s):\n`;
  for (const p of privileges) {
    out += `  ${p.name} [${p.access}]\n`;
    for (const duty of chain.dutiesByPrivilege.get(p.name) ?? []) {
      const roles = chain.rolesByDuty.get(duty.name) ?? [];
      out += `    → Duty: ${grantText(duty)}${roles.length > 0 ? ` → Role: ${roles.slice(0, 5).map(grantText).join(', ')}${roles.length > 5 ? ` (+${roles.length - 5} more)` : ''}` : ''}\n`;
    }
    const direct = chain.rolesByPrivilege.get(p.name) ?? [];
    if (direct.length > 0) out += `    → Role (direct): ${direct.slice(0, 5).map(grantText).join(', ')}${direct.length > 5 ? ` (+${direct.length - 5} more)` : ''}\n`;
  }
  out += `\nRead: the ${read} privilege(s) whose name begins with "${stem}"${cut ? ' (the first of more)' : ''}. ` +
    'A privilege with another name can grant the entity too; security_info(mode="artifact", artifactType="privilege") shows what one grants.\n' +
    'From code only: changes made in the client (Security configuration page) are not included.\n';
  return out;
}

export async function securityCoverageInfoTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const args = SecurityCoverageInfoArgsSchema.parse(request.params.arguments);
    const db = context.symbolIndex.getReadDb();
    // Resolve the caller's name to the canonical AOT name once (#686) — every
    // probe and side-table join below keys off this name.
    const subject = resolveCoverageSubject(db, args.objectName, args.objectType);
    const objName = subject.name;
    if (subject.extension) {
      const { name, kind, covered } = subject.extension;
      const text = covered ? useBaseObjectText(kind, objName, subject.type) : notCoveredText(name, kind, objName);
      return { content: [{ type: 'text', text }] };
    }

    const entity = subject.indexed && args.objectType === 'auto' ? await entityCoverageText(db, objName) : '';
    if (entity) return { content: [{ type: 'text', text: entity }] };

    let resolvedType = subject.type;
    if (resolvedType === 'auto') {
      const sym = db.prepare(
        `SELECT type FROM symbols WHERE name = ? AND type IN ('form','table','class','menu-item-display','menu-item-action','menu-item-output')
         ORDER BY CASE type WHEN 'form' THEN 0 WHEN 'table' THEN 1 WHEN 'class' THEN 2 ELSE 3 END LIMIT 1`
      ).get(objName) as any;
      if (sym) {
        resolvedType = sym.type.startsWith('menu-item') ? 'menu-item' : sym.type as any;
      }
    }

    let output = `Security coverage for: ${objName}`;
    if (resolvedType !== 'auto') output += ` (${resolvedType})`;
    output += '\n\n';

    // AxSecurityPolicy (row-level security / OLS) applies to a primary table; surface any that name this object.
    let olsSection = '';
    if (resolvedType === 'table' || resolvedType === 'auto') {
      try {
        const policies = db.prepare(
          `SELECT policy_name, query_name, operation, constrained_table, label
           FROM security_policies WHERE primary_table = ? ORDER BY policy_name`
        ).all(objName) as any[];
        if (policies.length > 0) {
          olsSection += `Row-level security (OLS) — ${policies.length} policy(ies) constrain table ${objName}:\n`;
          for (const p of policies) {
            olsSection += `  🔒 ${p.policy_name}`;
            olsSection += ` [${p.operation || 'AllOperations'}]`;
            if (p.query_name) olsSection += ` via query ${p.query_name}`;
            if (p.constrained_table) olsSection += ` (constrained)`;
            olsSection += '\n';
          }
          olsSection += '\n';
        } else if (!policiesIndexed(db)) {
          olsSection += OLS_UNKNOWN;
        }
      } catch (e) {
        // security_policies missing entirely (databases built before the
        // extractor landed) — same unknown as an empty table, not "none".
        if (process.env.DEBUG_LOGGING === 'true') console.warn('[securityCoverageInfo] security_policies query failed:', e);
        olsSection += OLS_UNKNOWN;
      }
    }

    // Find menu items targeting this object
    let menuItems: any[] = [];
    try {
      menuItems = db.prepare(
        `SELECT menu_item_name, menu_item_type, target_object, target_type FROM menu_item_targets
         WHERE target_object = ?
         ORDER BY menu_item_type, menu_item_name`
      ).all(objName) as any[];
    } catch (e) {
      // menu_item_targets table may not exist in older databases — non-fatal
      if (process.env.DEBUG_LOGGING === 'true') console.warn('[securityCoverageInfo] menu_item_targets query failed:', e);
    }

    // Fallback: if the object IS a menu item, use it directly
    if (menuItems.length === 0 && (resolvedType === 'menu-item' || resolvedType === 'auto')) {
      const directMenuItem = db.prepare(
        `SELECT name as menu_item_name, type as menu_item_type FROM symbols
         WHERE name = ? AND type IN ('menu-item-display','menu-item-action','menu-item-output') LIMIT 1`
      ).get(objName) as any;
      if (directMenuItem) {
        menuItems = [{ ...directMenuItem, target_object: objName, target_type: resolvedType }];
      }
    }

    // Also search by name match (a form named CustTable might have a menu item also named CustTable)
    if (menuItems.length === 0) {
      const sameNameMenuItems = db.prepare(
        `SELECT name as menu_item_name, type as menu_item_type FROM symbols
         WHERE name = ? AND type IN ('menu-item-display','menu-item-action','menu-item-output')`
      ).all(objName) as any[];
      menuItems.push(...sameNameMenuItems);
    }

    if (menuItems.length === 0 && !subject.indexed) {
      // Policies stored under the name are shown. The "not indexed" warning is left out: it
      // speaks of a table, and this name may not be one.
      if (olsSection !== OLS_UNKNOWN) output += olsSection;
      output += unknownObjectText(objName);
      return { content: [{ type: 'text', text: output }] };
    }

    if (menuItems.length === 0) {
      if (olsSection) output += olsSection;
      output += `No menu items found targeting: ${objName}\n`;
      output += `This object may not be directly exposed via a menu item, or menu item indexing has not been run.\n`;
      output += `\nTip: Security coverage requires both menu item indexing (Phase 1D) and security privilege indexing.\n`;
      return { content: [{ type: 'text', text: output }] };
    }

    if (olsSection) output += olsSection;

    output += `Exposed via ${menuItems.length} menu item(s):\n\n`;

    const allPrivileges = new Set<string>();

    // Batch-fetch entire privilege→duty→role chain in one query per step (avoids per-privilege/per-duty round-trips).
    const chain = securityChainFromIndex(db, menuItems.map(mi => mi.menu_item_name));
    const privilegesByMi = chain.privilegesByEntryPoint;
    const dutiesByPrivilege = new Map<string, Granted[]>();
    const dutiesCounts = new Map<string, number>();
    const rolesByDuty = new Map<string, Granted[]>();
    const rolesCounts = new Map<string, number>();
    for (const [k, v] of chain.dutiesByPrivilege) {
      dutiesCounts.set(k, v.length);
      dutiesByPrivilege.set(k, v.slice(0, 5));
    }
    for (const [k, v] of chain.rolesByDuty) {
      rolesCounts.set(k, v.length);
      rolesByDuty.set(k, v.slice(0, 3));
    }

    // Build output from pre-fetched data — no DB queries inside these loops
    for (const mi of menuItems) {
      const typeLabel = mi.menu_item_type === 'menu-item-display' ? 'MenuItemDisplay'
        : mi.menu_item_type === 'menu-item-action' ? 'MenuItemAction'
        : mi.menu_item_type === 'MenuItemAction' ? 'MenuItemAction'
        : mi.menu_item_type === 'MenuItemDisplay' ? 'MenuItemDisplay'
        : mi.menu_item_type || 'MenuItem';

      output += `  ${mi.menu_item_name} (${typeLabel}):\n`;

      const privileges = privilegesByMi.get(mi.menu_item_name) || [];

      if (privileges.length === 0) {
        output += `    No privileges found granting this menu item\n`;
      } else {
        output += `    Privileges (${privileges.length}):\n`;

        for (const priv of privileges) {
          allPrivileges.add(priv.privilege_name);
          output += `      ${priv.privilege_name} [${priv.access_level}]`;

          const duties = dutiesByPrivilege.get(priv.privilege_name) || [];
          const totalDuties = dutiesCounts.get(priv.privilege_name) ?? 0;

          if (duties.length > 0) {
            output += ` → Duty: ${duties.map(grantText).join(', ')}`;
            if (totalDuties > 5) output += ` (+${totalDuties - 5} more)`;

            for (const { name: dutyName } of duties) {
              const roles = rolesByDuty.get(dutyName) || [];
              const totalRoles = rolesCounts.get(dutyName) ?? 0;
              if (roles.length > 0) {
                output += ` → Role: ${roles.map(grantText).join(', ')}`;
                if (totalRoles > 3) output += ` (+${totalRoles - 3} more)`;
              }
            }
          }

          const direct = chain.rolesByPrivilege.get(priv.privilege_name) ?? [];
          if (direct.length > 0) {
            // Last on the line, so that it does not read as a role of the duty before it.
            output += `${duties.length > 0 ? ';' : ' →'} Role (direct): ${direct.slice(0, 3).map(grantText).join(', ')}`;
            if (direct.length > 3) output += ` (+${direct.length - 3} more)`;
          }

          output += '\n';
        }
      }
      output += '\n';
    }

    // Counted from the full lists; the lines above show only the first of each.
    const allDuties = distinctNames([...chain.dutiesByPrivilege.values()].flat());
    const ownRoles = distinctNames([...chain.rolesByDuty.values(), ...chain.rolesByPrivilege.values()].flat());
    const containing = rolesContaining(db, ownRoles);
    const allRoles = [...ownRoles, ...containing.map(r => r.name)];
    if (containing.length > 0) output += `${containingRolesText(containing)}\n`;

    // Summary
    output += `Summary:\n`;
    output += `  Total privileges with any access: ${allPrivileges.size}\n`;
    output += `  Total duties: ${allDuties.length}\n`;
    output += `  Total roles with any access: ${allRoles.length}\n`;

    if (allRoles.length > 0) {
      const roleList = allRoles.slice(0, 5).join(', ');
      output += `  Roles: ${roleList}${allRoles.length > 5 ? ` (+${allRoles.length - 5} more)` : ''}\n`;
    }
    // Administrators change roles, duties and privileges there; that is stored in the database.
    output += `  From code only: changes made in the client (Security configuration page) are not included.\n`;

    return { content: [{ type: 'text', text: output }] };
  } catch (error) {
    return {
      content: [
        {
          type: 'text',
          text: `Error getting security coverage: ${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}
