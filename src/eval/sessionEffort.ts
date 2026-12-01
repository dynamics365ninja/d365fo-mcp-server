/**
 * Count a task's tool calls from the harness's own session log, so a run's effort
 * does not depend on the agent counting itself.
 */
import { mcpServerOf } from '../cli/session/analyze.js';
import { locateSessionLogs, type SessionHost } from '../cli/session/locate.js';
import type { AgentSession } from '../cli/session/sessionLog.js';

/** The MCP server every eval write goes through (`.mcp.json`). */
export const EVAL_SERVER = 'd365fo-eval';

/** Harnesses whose logs `d365fo-mcp session` can read. */
const LOG_HOSTS: Record<string, SessionHost> = {
  'claude-code': 'claude',
  'github-copilot': 'copilot',
};

export interface LoggedEffort {
  toolCalls: number;
  failedToolCalls: number;
  /** The model that answered most requests in the window. */
  model?: string;
}

/**
 * What the log shows between `from` and `to` (epoch ms). `null` when it holds no
 * eval-server call there: the wrong log, or one not yet written, says nothing
 * about the run and must not be recorded as zero calls.
 */
export function effortFromSession(session: AgentSession, from: number, to: number): LoggedEffort | null {
  const within = (ts: number) => ts >= from && ts <= to;
  const calls = session.toolCalls.filter(c => within(c.ts) && mcpServerOf(c.name) === EVAL_SERVER);
  if (calls.length === 0) return null;

  const byModel = new Map<string, number>();
  for (const request of session.requests) {
    if (within(request.ts) && request.model) {
      byModel.set(request.model, (byModel.get(request.model) ?? 0) + 1);
    }
  }
  const model = [...byModel.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];

  return {
    toolCalls: calls.length,
    failedToolCalls: calls.filter(c => c.failed).length,
    ...(model ? { model } : {}),
  };
}

/** The newest session log the harness wrote for this project, if it writes one we can read. */
export function newestSessionLog(harness: string, project: string): string | undefined {
  const host = LOG_HOSTS[harness];
  return host ? locateSessionLogs({ host, project, last: 1 }).files[0] : undefined;
}
