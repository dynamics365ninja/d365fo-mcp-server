/**
 * get_object_info(objectType="security-privilege").
 *
 * The privilege itself is rendered by the reader behind
 * security_info(mode="artifact") — bridge first, index second — so the two tools
 * cannot give two answers about one object. This adds what that reader leaves out:
 * the data entity permissions (a privilege that only grants an entity otherwise
 * reads as "Entry Points: none"), the tags and the file.
 *
 * Raw XML is served by get_object_info's generic include:"xml" path.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { readIndexedXml } from '../../utils/indexedXmlLookup.js';
import { canonicalSymbolName } from '../../utils/symbolLookup.js';
import { listDataEntityPermissions } from '../xml/securityPrivilegeXml.js';
import { securityArtifactInfoTool } from './securityArtifactInfo.js';

const GetSecurityPrivilegeInfoArgsSchema = z.object({
  privilegeName: z.string().describe('Name of the AxSecurityPrivilege (e.g. "ContosoRentEquipmentMaintain")'),
});

const SYMBOL_TYPE = 'security-privilege';

/** Tags, file and data entity permissions; '' when the index cannot say. */
async function privilegeDetails(name: string, context: XppServerContext): Promise<string> {
  try {
    const db = context.symbolIndex.getReadDb();
    const canonical = canonicalSymbolName(db, name, [SYMBOL_TYPE]) ?? name;
    const row = db.prepare(
      `SELECT tags, file_path FROM symbols WHERE name = ? AND type = '${SYMBOL_TYPE}' LIMIT 1`,
    ).get(canonical) as { tags?: string; file_path?: string } | undefined;

    let out = '';
    const found = await readIndexedXml(db, canonical, [SYMBOL_TYPE]);
    if (found) {
      const permissions = listDataEntityPermissions(found.xml);
      out += permissions.length > 0
        ? `\nData Entity Permissions (${permissions.length}):\n` +
          permissions.map(p => `  ✓ ${p.name}  → ${p.allowed.join(', ') || 'nothing allowed'}\n`).join('')
        : '\nData Entity Permissions: none\n';
    } else {
      out += '\nData Entity Permissions: UNKNOWN — the XML of this privilege could not be read here.\n';
    }
    if (row?.tags) out += `\nTags: ${row.tags}\n`;
    const file = found?.ref.localPath ?? row?.file_path;
    if (file) out += `${row?.tags ? '' : '\n'}File: ${file}\n`;
    return out;
  } catch {
    return '';
  }
}

export async function getSecurityPrivilegeInfoTool(request: CallToolRequest, context: XppServerContext) {
  const parsed = GetSecurityPrivilegeInfoArgsSchema.safeParse(request.params.arguments);
  if (!parsed.success) {
    return {
      content: [{ type: 'text', text: `❌ Error getting security privilege info: ${parsed.error.message}` }],
      isError: true,
    };
  }
  const { privilegeName } = parsed.data;
  const result = await securityArtifactInfoTool({
    method: 'tools/call',
    params: { name: 'get_security_artifact_info', arguments: { name: privilegeName, artifactType: 'privilege' } },
  }, context);
  if (result.isError) return result;
  return {
    ...result,
    content: [{ type: 'text', text: result.content[0].text + await privilegeDetails(privilegeName, context) }],
  };
}
