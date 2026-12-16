/**
 * Get Security Privilege Info Tool
 * Reads an AxSecurityPrivilege from the SQLite index: label, tags, entry-point
 * permissions (menu items, data entity operations, etc.) and the duties that
 * include this privilege.  Azure-safe READ tool.
 *
 * Raw AOT XML is served by get_object_info's generic include:"xml" path — this
 * reader never needs to open files itself.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';

const GetSecurityPrivilegeInfoArgsSchema = z.object({
  privilegeName: z.string().describe('Name of the AxSecurityPrivilege (e.g. "ContosoRentEquipmentMaintain")'),
});

export async function getSecurityPrivilegeInfoTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const { privilegeName } = GetSecurityPrivilegeInfoArgsSchema.parse(request.params.arguments);
    const db = context.symbolIndex.getReadDb();

    const name = canonicalSymbolName(db, privilegeName, ['security-privilege']) ?? privilegeName;

    const symbol = db.prepare(
      `SELECT name, description, tags, model, file_path
       FROM symbols WHERE name = ? AND type = 'security-privilege' LIMIT 1`
    ).get(name) as {
      name: string; description?: string; tags?: string; model: string; file_path: string;
    } | undefined;

    if (!symbol) {
      return {
        content: [{ type: 'text', text: `Security privilege "${name}" not found.\n\nTip: run extract-metadata + build-database to index AxSecurityPrivilege objects, or search(type="security-privilege").` }],
        isError: true,
      };
    }

    const entryPoints = db.prepare(
      `SELECT entry_point_name, object_type, access_level
       FROM security_privilege_entries WHERE privilege_name = ? ORDER BY entry_point_name`
    ).all(symbol.name) as { entry_point_name: string; object_type?: string; access_level?: string }[];

    const duties = db.prepare(
      `SELECT DISTINCT duty_name FROM security_duty_privileges WHERE privilege_name = ? ORDER BY duty_name`
    ).all(symbol.name) as { duty_name: string }[];

    const lines: string[] = [];
    lines.push(`# AxSecurityPrivilege: \`${symbol.name}\``);
    lines.push('');
    lines.push(`**Model:** ${symbol.model}`);
    if (symbol.description) lines.push(`**Label:** ${symbol.description}`);
    if (symbol.tags) lines.push(`**Tags:** ${symbol.tags}`);
    lines.push(`**File:** \`${symbol.file_path}\``);

    if (entryPoints.length > 0) {
      lines.push('');
      lines.push(`## Entry-point permissions (${entryPoints.length})`);
      lines.push('');
      for (const ep of entryPoints) {
        const typeLabel = ep.object_type ? ` [${ep.object_type}]` : '';
        const accessLabel = ep.access_level ? ` → ${ep.access_level}` : '';
        lines.push(`- \`${ep.entry_point_name}\`${typeLabel}${accessLabel}`);
      }
    } else {
      lines.push('');
      lines.push('**Entry-point permissions:** none found. If this privilege was recently created or modified, re-index with `update_symbol_index(filePath=<AxSecurityPrivilege xml>)` or a full index build.');
    }

    if (duties.length > 0) {
      lines.push('');
      lines.push(`## Referenced by duties (${duties.length})`);
      lines.push('');
      lines.push(duties.map(d => `- \`${d.duty_name}\``).join('\n'));
    }

    return { content: [{ type: 'text', text: lines.join('\n') }] };
  } catch (error) {
    return {
      content: [{ type: 'text', text: `❌ Error getting security privilege info: ${error instanceof Error ? error.message : 'Unknown error'}` }],
      isError: true,
    };
  }
}
