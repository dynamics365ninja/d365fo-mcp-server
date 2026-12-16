/**
 * get_workspace_info on a server with no model.
 *
 *  1. A server nobody has set up (context.firstRunHint set) gets the first-run
 *     hint in front of its result. The "YOU MUST STOP — model name is a
 *     placeholder, fix .mcp.json" block used to follow it and contradict it, so
 *     a new user read two different instructions. The hint is the one to act on.
 *  2. A configured server with no model said `model name "null" is a
 *     placeholder`. It now says no model name is configured.
 */

import { describe, it, expect, vi } from 'vitest';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { XppServerContext } from '../../src/types/context.js';

const state = { modelName: null as string | null };

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    getModelName: () => state.modelName,
    getWriteAnchorModel: () => state.modelName,
    getAutoDetectedModelName: async () => state.modelName,
    getRawAutoDetectedModelName: async () => null,
    getAllDetectedProjects: () => [],
    getAmbiguousProjectPaths: () => [],
    getToolProjectSwitch: () => null,
    getDevEnvironmentType: async () => 'local',
    getMicrosoftPackagesPath: async () => null,
    forceProject: async () => null,
    getWorkspaceInfoDiagnostics: async () => ({
      modelName: state.modelName,
      modelSource: 'not configured',
      isModelSourceAutoDetected: false,
      projectPath: null,
      projectSource: 'not selected',
      ambiguousProjects: [],
      packagePath: null,
      packageSource: 'test',
      customPackagesPath: null,
      customPackagesSource: 'test',
    }),
  })),
}));

import { getWorkspaceInfoTool } from '../../src/tools/readers/getWorkspaceInfo.js';

const buildContext = (firstRunHint?: string): XppServerContext => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  const db = { prepare: vi.fn(() => stmt) };
  return {
    symbolIndex: { db, getReadDb: () => db, getLastIndexedAt: () => null } as any,
    parser: {} as any,
    cache: {} as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    ...(firstRunHint ? { firstRunHint } : {}),
  };
};

const call = async (context: XppServerContext, args: Record<string, unknown> = {}) => {
  const request: CallToolRequest = {
    method: 'tools/call',
    params: { name: 'get_workspace_info', arguments: args },
  };
  const result: any = await getWorkspaceInfoTool(request, context);
  return String(result.content[0].text);
};

describe('get_workspace_info — no model', () => {
  it('adds no configuration-problem block to a server nobody has set up', async () => {
    state.modelName = null;
    for (const args of [{}, { diagnostics: true }]) {
      const text = await call(buildContext('D365FO MCP server is not set up yet'), args);
      expect(text).not.toContain('YOU MUST STOP');
      expect(text).not.toContain('CONFIGURATION PROBLEM');
      expect(text).not.toContain('Configuration looks valid');
    }
  });

  it('says no model is configured, not that "null" is a placeholder', async () => {
    state.modelName = null;
    const text = await call(buildContext());
    expect(text).toContain('no model name is configured or detected');
    expect(text).not.toContain('"null"');
  });

  it('keeps its diagnostics, and does not call the configuration valid, when a file cannot be read (H-070)', async () => {
    const unreadable = "⛔ The server's configuration cannot be read completely";
    state.modelName = null;
    expect(await call(buildContext(unreadable))).toContain('no model name is configured or detected');
    state.modelName = 'ContosoExt';
    expect(await call(buildContext(), { diagnostics: true })).toContain('Configuration looks valid');
    expect(await call(buildContext(unreadable), { diagnostics: true })).not.toContain('Configuration looks valid');
  });

  it('still flags a placeholder model name on a configured server', async () => {
    state.modelName = 'MyModel';
    const text = await call(buildContext());
    expect(text).toContain('model name "MyModel" is a placeholder');
  });
});
