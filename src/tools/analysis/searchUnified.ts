/**
 * search Tool — unified search entry point.
 *
 * Replaces three search tools with one:
 *   • plain search (default) — name/keyword query across the whole index
 *   • batch — pass `queries[]` to run up to 10 searches in parallel
 *   • scope=extensions — restrict to custom/ISV models only
 *
 * Dispatch is by shape: `queries[]` → batch; else `scope:"extensions"` →
 * extension search; else a single search. Handler files stay where they are —
 * only the MCP surface is consolidated.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { XppServerContext } from '../../types/context.js';
import { fitBatch } from '../../utils/replyList.js';
import { searchTool } from './search.js';
import { batchSearchTool, SYMBOL_TYPES } from './batchSearch.js';
import { extensionSearchTool } from './extensionSearch.js';

const SearchArgsSchema = z
  .object({
    scope: z.enum(['all', 'extensions']).optional().default('all'),
    queries: z.array(z.any()).optional(),
    types: z.array(z.string()).min(1).optional(),
  })
  .passthrough();

function subRequest(name: string, args: Record<string, unknown>): CallToolRequest {
  return { method: 'tools/call', params: { name, arguments: args } };
}

export async function searchUnifiedTool(request: CallToolRequest, context: XppServerContext) {
  const parsed = SearchArgsSchema.safeParse(request.params.arguments ?? {});
  if (!parsed.success) {
    return {
      content: [{ type: 'text', text: `❌ search: invalid arguments — ${parsed.error.message}` }],
      isError: true,
    };
  }

  const { scope, queries, types, ...rest } = parsed.data;
  // `types` next to `type`: both count. An unknown `types` key used to be dropped without
  // a word, so the filter was ignored and every type came back.
  const explicit = typeof rest.type === 'string' && rest.type !== 'all' ? [rest.type] : [];
  const wanted = [...new Set([...explicit, ...(types ?? [])])];
  // Checked here for every mode: batch drops an unknown default filter and extension search
  // matches nothing, both without a word.
  const unknown = (types ?? []).filter(t => !(SYMBOL_TYPES as readonly string[]).includes(t));
  if (unknown.length > 0) {
    return {
      content: [{ type: 'text', text: `❌ search: unknown type(s) in \`types\`: ${unknown.join(', ')}. Valid: ${SYMBOL_TYPES.join(', ')}.` }],
      isError: true,
    };
  }

  // Batch mode: queries[] forwarded verbatim to batch_search; `types` is its default type filter.
  if (Array.isArray(queries) && queries.length > 0) {
    return batchSearchTool(subRequest('batch_search', {
      queries, ...rest, ...(types && !rest.globalTypeFilter ? { globalTypeFilter: wanted } : {}),
    }), context);
  }

  // Extensions-only single search: one type filter only.
  if (scope === 'extensions') {
    if (wanted.length > 1) {
      return { content: [{ type: 'text', text: '❌ search: scope="extensions" takes one type; pass `type`, or search without scope for several `types`.' }], isError: true };
    }
    return extensionSearchTool(subRequest('search_extensions', { ...rest, ...(wanted.length ? { type: wanted[0] } : {}) }), context);
  }

  // One type is a plain filtered search; several run one search per type.
  if (types) {
    if (wanted.length === 1) return searchTool(subRequest('search', { ...rest, type: wanted[0] }), context);
    const parts = await fitBatch(
      wanted.map(t => async (budget: number) =>
        ({ t, r: await searchTool(subRequest('search', { ...rest, type: t }), context, budget) })),
      p => (p.r as any).content?.[0]?.text?.length ?? 0,
    );
    return {
      content: [{ type: 'text', text: parts.map(p => `## type: ${p.t}\n\n${(p.r as any).content?.[0]?.text ?? ''}`).join('\n\n') }],
      ...(parts.every(p => (p.r as any).isError) ? { isError: true } : {}),
    };
  }

  // Default: single full-index search.
  return searchTool(subRequest('search', rest), context);
}

// This handler has no schema of its own — it is reached through a unified
// tool. Tool registration (name, description, inputSchema) lives in
// src/server/toolSchemas/, one file per published tool, aggregated by
// toolSchemas/index.ts. It is NOT in mcpServer.ts; that file only spreads
// the aggregated array into the ListTools response.
