/**
 * MCP tool definition for `search` (name/description/inputSchema),
 * extracted verbatim from mcpServer.ts. Serialized payload must not change
 * unintentionally — tests/utils/toolSchemaBudget.test.ts ratchets its size.
 */

export const searchTool = {
    name: 'search',
    description:
      'Search pre-indexed D365FO objects by name or keyword. Three modes in ONE tool:\n' +
      '• single (default) → pass `query`; returns name, type, model.\n' +
      '• batch → pass `queries[]` (max 10) to run searches in parallel.\n' +
      '• extensions → set `scope:"extensions"` for custom/ISV models only. Model names in those results are SOURCE models — never use them as create/modify targets.\n' +
      'Use get_object_info(objectType, name) when you know the exact name.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['all', 'extensions'],
          default: 'all',
          description: '[single] Whole index, or only custom/ISV models. Ignored with `queries[]`.',
        },
        query: { type: 'string', description: '[single|extensions] Object or member name. REQUIRED unless `queries[]`.' },
        type: {
          type: 'string',
          enum: ['class', 'table', 'field', 'method', 'enum', 'edt', 'form', 'query', 'view', 'map', 'report',
            'security-privilege', 'security-duty', 'security-role',
            'menu-item-display', 'menu-item-action', 'menu-item-output',
            'table-extension', 'class-extension', 'form-extension',
            'enum-extension', 'edt-extension', 'data-entity-extension', 'menu-extension',
            'all'],
          description: '[single] Object type ("all" = no filter).',
          default: 'all'
        },
        types: { type: 'array', items: { type: 'string' }, description: 'Types; also tile, kpi, cue, skill, menu, resource, form-part, composite-entity, business-event, workflow-type|-category|-approval|-task|-automated-task|-(participant|hierarchy|queue|due-date)-provider.' },
        prefix: { type: 'string', description: '[extensions] Object name prefix (e.g., ISV_, Contoso).' },
        limit: { type: 'number', description: '[single|extensions] Max rows', default: 20 },
        verbose: {
          type: 'boolean',
          default: false,
          description: '[single] Include related-searches/patterns/tips.',
        },
        queries: {
          type: 'array',
          description: '[batch] Up to 10 searches run in parallel; `scope`/`query` are then ignored.',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            properties: {
              // Deliberately terse: the top-level `query` above already spells
              // out what a query is, and this schema is paid for once per session.
              query: { type: 'string', description: 'Search query.' },
              type: {
                type: 'string',
                default: 'all',
                description: 'Filter by object type — same values as the top-level `type`.',
              },
              limit: {
                type: 'number',
                default: 10,
                description: 'Max results for this query',
              },
            },
            required: ['query'],
          },
        },
      },
    },
  };
