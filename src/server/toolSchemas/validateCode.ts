/**
 * MCP tool definition for `validate_code` (name/description/inputSchema),
 * extracted verbatim from mcpServer.ts. Serialized payload must not change
 * unintentionally — tests/utils/toolSchemaBudget.test.ts ratchets its size.
 */

export const validateCodeTool = {
    name: 'validate_code',
    description:
      'Static validator for generated X++/XML: paste it as code, or name stored objects. Choose a `mode`:\n' +
      '• syntax → offline best-practice/BP validator (no xppbp.exe). Structured violations {rule, severity, line, excerpt, fix}.\n' +
      '• references → semantic reference resolver (index-only): verifies every type, field, method (incl. arity), enum, label and intrinsic (tableStr/fieldStr/…) EXISTS in the indexed codebase. codeType="xml-table" checks XML refs instead: EDT/enum/relation/extends/label.\n' +
      'Call mode="both" AFTER generating, BEFORE writes; fix errors in the same turn. Write tools run references internally when GROUNDING_ENFORCE=true.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['both', 'syntax', 'references'],
          description: 'both = run the two checks in ONE call (preferred).',
        },
        code: {
          type: 'string',
          description: 'The full X++ or XML text.',
        },
        objects: {
          type: 'array',
          items: { type: ['string', 'object'] },
          description: 'Instead of code: AOT names, {objectType, objectName}, paths or "git:<ref>" (changes).',
        },
        codeType: {
          type: 'string',
          enum: ['xpp', 'xml-table', 'xml-form', 'xml-any', 'xml-report'],
          default: 'xpp',
          description: '[syntax] "xpp" X++ (default), "xml-table" AxTable, "xml-form" AxForm(+Extension), "xml-report" AxReport, "xml-any" other.',
        },
        context: {
          type: 'string',
          description: 'Owning class or table, for the messages.',
        },
      },
      required: ['mode'],
    },
  };
