/**
 * Effort counted from a session log: only the eval server's calls, only inside the
 * task's time window, and never a zero for a log that shows nothing.
 */
import { describe, expect, it } from 'vitest';
import type { AgentSession } from '../../src/cli/session/sessionLog';
import { effortFromSession, newestSessionLog } from '../../src/eval/sessionEffort';

const call = (ts: number, name: string, failed = false) => ({ ts, name, durationMs: 1, resultChars: 1, failed });
const request = (ts: number, model: string) => ({
  ts, model, purpose: '', inputTokens: 0, cachedTokens: 0, outputTokens: 0, cost: null,
});

const session = (over: Partial<AgentSession>): AgentSession => ({
  format: 'test',
  sessionId: null,
  costUnit: null,
  toolDurationKind: 'wall',
  requests: [],
  toolCalls: [],
  turns: 0,
  resultTruncationCap: null,
  ...over,
});

describe('effortFromSession', () => {
  it('counts eval-server calls of both harness spellings inside the window', () => {
    const logged = effortFromSession(session({
      toolCalls: [
        call(50, 'mcp__d365fo-eval__search'),
        call(110, 'mcp__d365fo-eval__search'),
        call(120, 'mcp_d365fo-eval_d365fo_file', true),
        call(130, 'mcp__d365fo-mcp-tools__search'),
        call(140, 'Bash', true),
        call(250, 'mcp__d365fo-eval__search'),
      ],
      requests: [request(105, 'model-b'), request(115, 'model-a'), request(125, 'model-a'), request(260, 'model-b')],
    }), 100, 200);

    expect(logged).toEqual({ toolCalls: 2, failedToolCalls: 1, model: 'model-a' });
  });

  it('says nothing, rather than zero, when the window holds no eval call', () => {
    const logged = effortFromSession(session({ toolCalls: [call(10, 'mcp__d365fo-eval__search')] }), 100, 200);

    expect(logged).toBeNull();
  });

  it('has no log to read for an unknown harness', () => {
    expect(newestSessionLog('some-other-host', process.cwd())).toBeUndefined();
  });
});
