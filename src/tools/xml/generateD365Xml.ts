/**
 * D365FO XML Generator Tool
 * Generates D365FO XML content for classes, tables, enums, etc.
 * Returns XML as text - user/Copilot creates the physical file
 * Works remotely through Azure (no file system access needed)
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { escapeXml } from '../../utils/xmlEscape.js';
import { z } from 'zod';
import { getConfigManager } from '../../utils/configManager.js';
import { resolveCreateObjectName, renameDisclosure, applyRenameToContent } from '../write/createObjectName.js';
import { resolvePackageNameAsModel, resolveWriteTarget } from '../write/resolveWriteTarget.js';

const GenerateD365XmlArgsSchema = z.object({
  objectType: z
    .enum([
      'class', 'table', 'enum', 'form', 'query', 'view', 'data-entity', 'report',
      'edt', 'edt-extension',
      'table-extension', 'form-extension', 'data-entity-extension', 'enum-extension', 'query-extension',
      'view-extension',
      'menu-item-display', 'menu-item-action', 'menu-item-output',
      'menu-item-display-extension', 'menu-item-action-extension', 'menu-item-output-extension',
      'menu', 'menu-extension',
      'security-privilege', 'security-duty', 'security-role',
      'security-duty-extension', 'security-role-extension', 'map',
      'service', 'service-group',
    ])
    .describe('Type of D365FO object'),
  objectName: z
    .string()
    .describe('Name of the object (e.g., MyHelperClass, MyCustomTable)'),
  modelName: z
    .string()
    .optional()
    .describe('Model name (e.g., ContosoExtensions). Auto-detected from mcp.json if omitted.'),
  sourceCode: z
    .string()
    .optional()
    .describe('X++ source code for the object (class declaration, methods, etc.)'),
  properties: z
    .record(z.string(), z.any())
    .optional()
    .describe('Additional properties for the object (extends, implements, label, etc.)'),
  packageName: z
    .string()
    .optional()
    .describe('Package name, when it differs from the model name. Resolved from the descriptor if omitted.'),
  packagePath: z
    .string()
    .optional()
    .describe('Metadata root the package lives in. Resolved as for create if omitted.'),
});

/**
 * The generate tool used to declare its own XmlTemplateGenerator, advertised as a
 * mirror of createD365File.ts's. It was not one: 26 of the 27 shared methods had
 * diverged. Both now import the single implementation — see
 * ./xmlTemplateGenerator.ts for the list of fixes that never crossed the fork.
 */
import { XmlTemplateGenerator } from './xmlTemplateGenerator.js';
import { foldJsonTableSource } from './createListSpecs.js';
import { normalizeCreateSpecValues } from './createSpecValues.js';
import { withFieldBaseTypes } from '../write/edtFieldTypes.js';
import { applyNestedCreateValues } from './createNestedValues.js';
import { unreadEntryKeys, unreadEntryKeysNote, unwrittenCreateKeys, unwrittenKeysNote } from '../write/createKeyAccounting.js';
export { XmlTemplateGenerator };

/**
 * Generate D365FO XML handler function
 */
export async function handleGenerateD365Xml(
  request: CallToolRequest,
  context?: { symbolIndex?: { getReadDb?: () => unknown } },
): Promise<any> {
  try {
    const types = GenerateD365XmlArgsSchema.shape.objectType.options as readonly string[];
    const asked = request.params.arguments?.objectType;
    if (typeof asked === 'string' && !types.includes(asked)) {
      return {
        content: [{ type: 'text', text: `❌ action="generate" has no preview for objectType="${asked}". ` +
          `Use d365fo_file(action="create", objectType="${asked}", …), which writes the file. ` +
          `Previews exist for: ${types.join(', ')}.` }],
        isError: true,
      };
    }
    const args = GenerateD365XmlArgsSchema.parse(request.params.arguments);
    const folded = foldJsonTableSource(args);
    if ('refusal' in folded) return { content: [{ type: 'text', text: folded.refusal }], isError: true };
    Object.assign(args, folded);
    const specs = normalizeCreateSpecValues(args.objectType, args.properties);
    if (specs.refusal) return { content: [{ type: 'text', text: specs.refusal }], isError: true };
    args.properties = specs.properties;

    // Resolve model name: arg → mcp.json modelName → workspacePath segment
    const configManager = getConfigManager();
    // Loaded before anything reads it: the model, the naming and the write target.
    await configManager.ensureLoaded();
    const requestedModel = args.modelName || configManager.getModelName();
    if (!requestedModel) {
      const errorMsg =
        '❌ ERROR: modelName could not be resolved.\n\n' +
        'Provide it in one of these ways:\n' +
        '  1. Pass modelName explicitly in the tool call arguments\n' +
        '  2. Add modelName to .mcp.json context: { "context": { "modelName": "YourModel" } }\n' +
        '  3. Add workspacePath ending with the package/model name: { "context": { "workspacePath": "K:\\\\...\\\\YourModel" } }';
      return { content: [{ type: 'text', text: errorMsg }], isError: true };
    }
    // A package name means the package's one model, before the name is derived
    // from it: create resolves it at the same point (see resolvePackageNameAsModel).
    const alias = args.packageName ? { modelName: requestedModel } : await resolvePackageNameAsModel(requestedModel);
    const modelName = alias.modelName;
    const aliasNote = alias.note ? `\n${alias.note}` : '';

    console.error(
      `[generate_d365fo_xml] Generating XML for ${args.objectType}: ${args.objectName}, model: ${modelName}`
    );

    // Determine object folder based on type
    const objectFolderMap: Record<string, string> = {
      class: 'AxClass',
      table: 'AxTable',
      enum: 'AxEnum',
      form: 'AxForm',
      query: 'AxQuery',
      view: 'AxView',
      'data-entity': 'AxDataEntityView',
      report: 'AxReport',
      edt: 'AxEdt',
      'edt-extension': 'AxEdtExtension',
      'table-extension': 'AxTableExtension',
      'form-extension': 'AxFormExtension',
      'data-entity-extension': 'AxDataEntityViewExtension',
      'enum-extension': 'AxEnumExtension',
      'menu-item-display': 'AxMenuItemDisplay',
      'menu-item-action': 'AxMenuItemAction',
      'menu-item-output': 'AxMenuItemOutput',
      'menu-item-display-extension': 'AxMenuItemDisplayExtension',
      'menu-item-action-extension': 'AxMenuItemActionExtension',
      'menu-item-output-extension': 'AxMenuItemOutputExtension',
      menu: 'AxMenu',
      'menu-extension': 'AxMenuExtension',
      'query-extension': 'AxQuerySimpleExtension',
      'view-extension': 'AxViewExtension',
      'security-privilege': 'AxSecurityPrivilege',
      'security-duty': 'AxSecurityDuty',
      'security-role': 'AxSecurityRole',
      'security-duty-extension': 'AxSecurityDutyExtension',
      'security-role-extension': 'AxSecurityRoleExtension',
      map: 'AxMap',
      service: 'AxService',
      'service-group': 'AxServiceGroup',
    };

    const objectFolder = objectFolderMap[args.objectType];
    if (!objectFolder) {
      throw new Error(`Unsupported object type: ${args.objectType}`);
    }

    // The name create would write. A preview under any other name is a preview of
    // a different object, and the caller's class declaration got renamed to match it.
    const naming = resolveCreateObjectName(
      args,
      modelName,
      context?.symbolIndex,
      (note: string) => console.error(`[generate_d365fo_xml] ${note}`),
    );
    if (naming.kind === 'refused') {
      return {
        content: [{ type: 'text', text: `❌ Not generated: ${naming.message}` }],
        isError: true,
      };
    }
    const finalObjectName = naming.finalObjectName;

    // Generate XML content
    let xmlContent = XmlTemplateGenerator.generate(
      args.objectType,
      finalObjectName,
      args.sourceCode,
      args.properties && await withFieldBaseTypes(args.objectType, args.properties, context)
    );
    // As in create: classnum()/classStr() of the name as passed follow the rename.
    const nested = applyNestedCreateValues(xmlContent, args.objectType, args.properties, /^table(-extension)?$/.test(args.objectType));
    xmlContent = nested.xml;
    if (finalObjectName !== args.objectName && args.sourceCode) {
      xmlContent = applyRenameToContent(xmlContent, args.objectName, finalObjectName, '[generate_d365fo_xml]');
    }

    // For reports: convert any remaining CDATA <Text> to entity-encoded form.
    // The generator now emits entity-encoded directly, but guard against xmlContent
    // passed in pre-generated form with CDATA.
    if (args.objectType === 'report') {
      xmlContent = xmlContent.replace(
        /<Text><!\[CDATA\[([\s\S]*?)\]\]><\/Text>/g,
        (_m, inner: string) => `<Text>${escapeXml(inner)}</Text>`
      );
    }

    console.error(
      `[generate_d365fo_xml] Generated XML content: ${xmlContent.length} bytes`
    );

    // The file create would write: the custom write root, the package the
    // descriptor names, explicit packageName/packagePath (see resolveWriteTarget).
    // Building `<packagePath>\<model>\<model>` here recommended the Microsoft
    // PackagesLocalDirectory where create wrote into the custom write root.
    const target = await resolveWriteTarget({
      modelName,
      objectFolder,
      objectName: finalObjectName,
      packageName: args.packageName,
      packagePath: args.packagePath,
      logPrefix: '[generate_d365fo_xml]',
    });
    const recommendedPath = target.normalizedFullPath;
    const targetNote = aliasNote + target.notes.map(n => `\n${n}`).join('');

    // Return XML content with instructions
    const instructions = `✅ Generated D365FO ${args.objectType} XML for: ${finalObjectName}${renameDisclosure(finalObjectName, args.objectName)}${targetNote}

📋 Model: ${target.modelName}
📁 Recommended path: ${recommendedPath}

⚠️ CRITICAL NEXT STEPS (GitHub Copilot MUST do this):

1. **Create the file** using create_file tool:
   - Path: ${recommendedPath}
   - Content: Use the XML content below (between xml markers)
   - ⚠️ IMPORTANT: D365FO requires UTF-8 with BOM encoding!
   - VS Code create_file uses UTF-8 without BOM by default, which may cause "unicode substitution character" errors

2. **If you see encoding errors**, manually add UTF-8 BOM:
   - Open file in hex editor
   - Ensure first 3 bytes are: EF BB BF (UTF-8 BOM)
   - Or use d365fo_file(action="create") tool instead (if MCP server runs on local Windows)

3. **Add to Visual Studio project** (.rnrproj):
   <Content Include="${recommendedPath.replace(/\\/g, '\\\\')}" />
   
4. **Build the project** to synchronize with AOT

---

📄 XML Content (copy exactly, do not modify):

\`\`\`xml
${xmlContent}
\`\`\`

---

💡 **Alternative:** If MCP server runs on local Windows, use \`d365fo_file(action="create")\` tool instead - it handles UTF-8 BOM automatically and adds to VS project.`;

    return {
      content: [
        {
          type: 'text',
          text: instructions + nested.note + unwrittenKeysNote(args.objectType, unwrittenCreateKeys({
            objectType: args.objectType, objectName: finalObjectName,
            properties: args.properties, asked: args.properties, xml: xmlContent, source: 'generate',
          }), nested.note, 'generate') + unreadEntryKeysNote(unreadEntryKeys(args.objectType, finalObjectName, args.properties)),
        },
      ],
    };
  } catch (error) {
    console.error(`[generate_d365fo_xml] Error:`, error);
    return {
      content: [
        {
          type: 'text',
          text: `❌ Error generating D365FO XML:\n\n${error instanceof Error ? error.message : 'Unknown error'}`,
        },
      ],
      isError: true,
    };
  }
}
