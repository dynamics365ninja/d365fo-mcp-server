/**
 * MCP tool definition for `get_workspace_info` (name/description/inputSchema),
 * extracted verbatim from mcpServer.ts. Serialized payload must not change
 * unintentionally — tests/utils/toolSchemaBudget.test.ts ratchets its size.
 *
 * `changes` was folded in from the retired `review_workspace_changes` tool.
 * Both were LOCAL, read-only and about the same workspace, and the retired
 * tool's published description promised "BP violations, missing labels, CoC
 * patterns" while its handler only ever ran `git diff HEAD --unified=3` and
 * appended undo hints. The knob below describes what it actually returns.
 */

export const getWorkspaceInfoTool = {
    name: 'get_workspace_info',
    description: `ALWAYS call FIRST at session start. Returns model name, package path, framework directory, project path, environment type, and EXTENSION_PREFIX. Flags placeholder model names and missing prefix. Pass projectName/projectPath when you have the project's name or path. Authoritative source for target model — not search results.`,
    inputSchema: {
      type: 'object',
      properties: {
        projectName: {
          type: 'string',
          description: 'The PROJECT file name, e.g. "Contoso - FeatureManagement" — pass it whenever you have one: the USER named it, or an earlier call listed it. NOT a model name, and not a guess from a ticket: one model has many projects, so naming it selects none. Steers WRITES only; reads span every model already.',
        },
        projectPath: {
          type: 'string',
          description: 'Absolute path to a .rnrproj file. Use when projectName is ambiguous, none was auto-selected, or D365FO_SOLUTIONS_PATH is unset. Example: "K:\\\\repos\\\\Contoso\\\\MyProject\\\\MyProject.rnrproj"',
        },
        changes: {
          type: 'boolean',
          default: false,
          description: 'Return the uncommitted X++ changes (per object: elements added/removed/changed, then `git diff HEAD` and rollback hints) INSTEAD of the configuration. Review-only — not a way to verify a write.',
        },
        base: {
          type: 'string',
          description: 'With changes: compare the working tree with the merge base of this ref (e.g. "origin/main"), per object, no raw diff.',
        },
        deepLink: {
          type: 'string',
          description: 'Menu item or "class:<Name>", optional "@USMF": its URL on the dev environment INSTEAD of the configuration. Built, not opened.',
        },
        diagnostics: {
          type: 'boolean',
          default: false,
          description: 'Include verbose sections (config sources, suffix, project paths, index scan, stdio handshake). Use when debugging config or connectivity.',
        },
      },
      required: [],
    },
  };
