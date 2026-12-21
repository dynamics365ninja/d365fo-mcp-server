/**
 * MCP tool definition for `d365fo_file` (name/description/inputSchema).
 *
 * `undo` was folded in from the retired `undo_last_modification` tool: the
 * subject (a file this tool wrote) and the `filePath` parameter were already
 * here, and the tool is already annotated destructive.
 *
 * Deliberately carries the DISCRIMINATORS only (action / objectType /
 * operation as closed enums) — never the parameters behind them. The per-
 * operation and per-objectType contracts live in src/tools/d365foFileOpSpecs.ts
 * and are fetched on demand via get_knowledge(kind="op-spec", topic=…), because
 * this payload is re-sent on every request while a call needs exactly one of
 * them (issue #825). Every missing-parameter error names that lookup, so the
 * contract stays one call away.
 *
 * Serialized payload must not change unintentionally —
 * tests/utils/toolSchemaBudget.test.ts ratchets its size.
 */

export const d365foFileTool = {
    name: 'd365fo_file',
    description: `D365FO AOT object files and VS projects. Choose an \`action\`:
• create → write a NEW object file into PackagesLocalDirectory (auto-added to .rnrproj). THE WRITE STEP — incomplete until isError=false; ⚠️/❌ = failure. Extensions: objectName="Base.PrefixExtension".
• project → VS project/.sln ops, params.operation: create|delete (confirm)|add-to-solution|add/remove-object.
• modify → edit an EXISTING object. APPLIES IMMEDIATELY, no dry-run — confirm with the user first; revert with action="undo". Needs \`operation\`.
• delete → remove an object's XML from disk AND un-register it from every .rnrproj listing it. IRREVERSIBLE — confirm with the user first.
• undo → roll back \`filePath\`: git-tracked → git checkout HEAD, which discards ALL uncommitted changes to that file, not just the last edit; untracked/outside git → deleted only if created this session.
• generate → XML as TEXT only, no write (Azure/Linux fallback). Try create first. The rest need Windows.
📖 Parameters are NOT inlined here: get_knowledge(kind="op-spec", topic="<operation>"|"<objectType>") returns its contract — pass its values nested in \`params\` (modify) / \`properties\` (create), along with any packageName/packagePath/solutionPath/workspacePath override.`,
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'project', 'modify', 'delete', 'undo', 'generate'],
        },
        objectType: {
          type: 'string',
          enum: [
            'class', 'table', 'enum', 'form', 'query', 'view', 'data-entity', 'report', 'edt',
            'table-extension', 'class-extension', 'form-extension', 'enum-extension', 'edt-extension',
            'data-entity-extension', 'query-extension', 'menu-item-display-extension',
            'menu-item-action-extension', 'menu-item-output-extension', 'menu-extension',
            'menu-item-display', 'menu-item-action', 'menu-item-output', 'menu',
            'security-privilege', 'security-duty', 'security-role',
            'security-duty-extension', 'security-role-extension',
            'ignore-diagnostic-list', 'model-descriptor',
            'business-event', 'tile', 'kpi', 'map',
            'service', 'service-group',
            'macro', 'configuration-key', 'security-policy', 'aggregate-measurement', 'aggregate-dimension', 'aggregate-data-entity', 'license-code',
            'workflow-category', 'workflow-type', 'workflow-approval',
          ],
          description:
            'Security/menu-item types are separate AOT folders — NEVER security-privilege for duty/role. ' +
            '[modify]/[generate] cover core families + *-extension variants.'
        },
        objectName: {
          type: 'string',
          description: 'Base name WITHOUT model prefix. Extension classes: "{Base}_Extension".'
        },
        modelName: {
          type: 'string',
          description: 'Target model — auto-detected. NEVER from search results (source models).'
        },
        sourceCode: {
          type: 'string',
          description: 'X++ source. FOR CLASSES auto-split: <Declaration> = class line + member vars; <Methods> = each method after the closing }.'
        },
        properties: {
          type: 'object',
          additionalProperties: true,
          description: '[create] Per-objectType properties (op-spec).'
        },
        addToProject: { type: 'boolean', description: 'Add to the active .rnrproj.', default: true },
        projectPath: {
          type: 'string',
          description: '.rnrproj path, auto-detected.',
        },
        xmlContent: { type: 'string', description: 'Complete XML written verbatim (+overwrite=true rewrites an object).' },
        overwrite: { type: 'boolean', description: 'Allow overwriting.', default: false },
        groundingToken: {
          type: 'string',
          description: 'From prepare(change/create). Required for *-extension when GROUNDING_ENFORCE=true; object-bound.',
        },
        // action=modify only
        operation: {
          type: 'string',
          enum: [
            'add-method', 'remove-method', 'replace-code',
            'add-field', 'modify-field', 'rename-field', 'replace-all-fields', 'remove-field',
            'add-display-method', 'add-table-method',
            'add-index', 'modify-index', 'remove-index',
            'add-full-text-index', 'remove-full-text-index',
            'add-table-mapping', 'remove-table-mapping',
            'add-relation', 'remove-relation',
            'add-delete-action', 'remove-delete-action',
            'add-field-group', 'remove-field-group', 'add-field-to-field-group', 'remove-field-from-field-group',
            'add-field-modification',
            'add-data-source', 'add-control', 'remove-control', 'rename-control',
            'add-entry-point', 'remove-entry-point', 'add-data-entity-permission',
            'add-service-operation', 'remove-service-operation',
            'add-duty', 'remove-duty', 'add-privilege', 'remove-privilege',
            'remove-diagnostic-suppression', 'add-diagnostic-suppression',
            'add-module-reference', 'remove-module-reference',
            'add-enum-value', 'modify-enum-value', 'remove-enum-value',
            'add-menu-item-to-menu', 'add-submenu', 'move-control', 'wrap-controls',
            'modify-property',
            'add-query-range', 'remove-query-range', 'add-query-field',
            'report-design', 'rename-object',
          ],
          description:
            '[modify] REQUIRED unless using operations[]. add-method also UPDATES in place; ' +
            'replace-code: surgical oldCode→newCode.'
        },
        operations: {
          type: 'array',
          maxItems: 20,
          description:
            '[modify|create] PREFERRED for 2+ edits to the SAME object — ONE call. ' +
            'On create they run against the just-created object, under the name it actually got. ' +
            'Entries are {operation, …op-spec params}; objectType/objectName/modelName stay top-level. ' +
            'Applied in order, stopped at the first failure, per-operation results back.',
          items: { type: 'object', additionalProperties: true },
        },
        params: {
          type: 'object',
          additionalProperties: true,
          description:
            '[modify|project] Operation-specific parameters as ONE nested object, per the op-spec lookup above. ' +
            'A missing/wrong one returns the COMPLETE spec.',
        },
        createBackup: { type: 'boolean', description: '[modify] Back up first.', default: false },
        filePath: { type: 'string', description: '[modify|delete] Absolute XML path — bypasses symbol-DB lookup. Use for objects just created. [undo] REQUIRED: the file to roll back.' },
      },
      required: ['action'],
    },
  };
