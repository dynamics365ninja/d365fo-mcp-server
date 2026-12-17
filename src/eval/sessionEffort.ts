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
  const evalCalls = session.toolCalls.filter(c => within(c.ts) && mcpServerOf(c.name) === EVAL_SERVER);
  if (evalCalls.length === 0) return null;

  // A wave's log holds the session that runs it and one helper per task. The task is the
  // work of one agent: the one with the most calls in its window, not the sum of all.
  const byAgent = new Map<string | undefined, number>();
  for (const c of evalCalls) byAgent.set(c.agent, (byAgent.get(c.agent) ?? 0) + 1);
  const agent = [...byAgent.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const calls = evalCalls.filter(c => c.agent === agent);

  const byModel = new Map<string, number>();
  for (const request of session.requests) {
    if (within(request.ts) && request.agent === agent && request.model) {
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

/** Newest logs tried for `--session-log auto`. */
const LOGS_TRIED = 5;

/** The newest session logs the harness wrote for this project, newest first; none if we cannot read its logs. */
export function newestSessionLogs(harness: string, project: string): string[] {
  const host = LOG_HOSTS[harness];
  return host ? locateSessionLogs({ host, project, last: LOGS_TRIED }).files : [];
}

/**
 * The effort in the first of `files` that holds eval calls in the window. The newest log need
 * not be the run's: another session in the project, or the one that started it, may write later.
 * A log that cannot be read is passed over; if none can, its error is thrown.
 */
export function effortFromLogs(
  files: string[],
  read: (file: string) => AgentSession,
  from: number,
  to: number,
): LoggedEffort | null {
  let readable = 0;
  let failure: unknown;
  for (const file of files) {
    try {
      const logged = effortFromSession(read(file), from, to);
      readable++;
      if (logged) return logged;
    } catch (error) {
      failure ??= error;
    }
  }
  if (readable === 0 && failure !== undefined) throw failure;
  return null;
}
