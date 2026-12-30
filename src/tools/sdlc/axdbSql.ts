import { resolveAxDbConfig, SQL_DATA_NOTICE } from '../../config/axdbSql.js';
import type { AxDbMethod } from '../../bridge/bridgeTypes.js';
import { SqlInputSchema, sqlContract } from './axdbSql/contract.js';
import { boundedSqlResult } from './axdbSql/output.js';

export interface AxDbContext {
  bridge?: { isReady?: boolean; axdbSqlAvailable?: boolean; axdbBlocksData?: boolean; callAxDb: (method: AxDbMethod, args: Record<string, unknown>) => Promise<unknown> };
}
const reply = (data: unknown, isError = false) => ({
  ...(isError ? { isError: true } : {}), content: [{ type: 'text' as const, text: JSON.stringify(data) }],
});

export async function axdbSqlTool(args: unknown, context: AxDbContext) {
  try {
    const input = SqlInputSchema.parse(args);
    if (input.action === 'contract') return reply(sqlContract());
    // A setting that does not resolve (a timeout out of range, a connection string where a
    // server name belongs) is named here. The bridge was started without SQL for the same
    // reason, so falling through would only report "bridge unavailable".
    let config: ReturnType<typeof resolveAxDbConfig>;
    try {
      config = resolveAxDbConfig();
    } catch (error) {
      return reply({ code: 'SQL_CONFIG_INVALID', message: `${error instanceof Error ? error.message : String(error)}. Fix it with d365fo-mcp config sql, then restart MCP.` }, true);
    }
    if (!config) return reply({ code: 'SQL_DISABLED', message: `SQL is off on this server. The user can turn it on with d365fo-mcp config sql and an MCP restart; if you mention that, also say: ${SQL_DATA_NOTICE} Do not read AxDB another way (a terminal, a script, a SQL client) unless the user asks for it.` }, true);
    if (!context.bridge?.isReady || !context.bridge.axdbSqlAvailable)
      return reply({ code: 'SQL_BRIDGE_UNAVAILABLE', message: 'An updated Windows bridge with AxDB SQL enabled is required. On the D365FO developer VM run npm run bridge:build to verify, then stop MCP and run dotnet build bridge/D365MetadataBridge -c Release to update the deployed binary. Restart MCP.' }, true);
    // An older bridge ignores the list without a word, so the query must not reach it.
    if (input.action === 'query' && config.blockedData.length > 0 && !context.bridge.axdbBlocksData)
      return reply({ code: 'SQL_BRIDGE_OUTDATED', message: 'This bridge was built before sql.blockedData existed and cannot block sensitive tables, so no query was sent. On the D365FO developer VM stop MCP, run dotnet build bridge/D365MetadataBridge -c Release, then restart MCP.' }, true);
    const methods = { status: 'axdbStatus', schema: 'axdbSchema', query: 'axdbQuery' } as const;
    const { action, ...parameters } = input;
    const result = await context.bridge.callAxDb(methods[action], parameters);
    if (!result || typeof result !== 'object' || !('success' in result) || typeof result.success !== 'boolean')
      throw new Error('Invalid SQL bridge response; operation outcome cannot be established.');
    const bounded = boundedSqlResult(result as Record<string, unknown>);
    if (action === 'status') bounded.notice = SQL_DATA_NOTICE + (config.blockedData.length > 0
      ? ' Queries on blockedData are refused.'
      : ' The user switched sql.blockedData off: bank, ID, HR and contact data can be read too.');
    return reply(bounded, !result.success);
  } catch (error) {
    return reply({ code: 'SQL_ERROR', message: String(error instanceof Error ? error.message : error).slice(0, 1500) }, true);
  }
}
