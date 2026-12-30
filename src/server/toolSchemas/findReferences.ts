/**
 * MCP tool definition for `find_references` (name/description/inputSchema),
 * extracted verbatim from mcpServer.ts. Serialized payload must not change
 * unintentionally — tests/utils/toolSchemaBudget.test.ts ratchets its size.
 */

export const findReferencesTool = {
    name: 'find_references',
    description: 'Find all references (where-used) to a class, method, field, table, enum, EDT, or LABEL. For a method, SCOPE it to its declaring type — pass "Owner.method" (e.g. "SalesTable.initFromSalesQuotationTable"), set ownerName alongside a bare method name, or pass an AOT path ("/Tables/SalesTable/Methods/initFromSalesQuotationTable"). A bare method name (no owner) matches that name on every type and over-reports. For a label, pass the label id as targetName (e.g. "@WAX2194" or "@MyLabelFile:MyLabel"); results span every referencing object type (tables, forms, EDTs, enums, reports, menu items, …), not just code. With the xref database `references` has one entry per caller: `uses` = lines by type; `limit` counts uses. Without it only custom models are read, from disk.',
    inputSchema: {
      type: 'object',
      properties: {
        targetName: {
          type: 'string',
          description: 'Target name. Labels: the id exactly as written — "@WAX2194" or "@LabelFile:LabelId".'
        },
        targetType: {
          type: 'string',
          enum: ['class', 'method', 'field', 'table', 'enum', 'edt', 'form', 'query', 'view', 'data-entity', 'map', 'report', 'menu-item', 'menu', 'index', 'field-group', 'label', 'all'],
          description: 'Scopes a bare name to that type. An enum value: "Enum::Value" with "enum"; an index or field group: "Table.Name".'
        },
        ownerName: {
          type: 'string',
          description: 'Declaring table/class/form of a bare method name in targetName.'
        },
        limit: {
          type: 'number',
          description: 'Max references to return',
          default: 50,
          minimum: 1
        },
        referencedFrom: {
          type: 'string',
          enum: ['all', 'code', 'metadata'],
          description: 'Only X++ code or only declarative metadata references'
        },
      },
      required: ['targetName'],
    },
  };
