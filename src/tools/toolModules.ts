/**
 * Tool implementations, loaded on first use rather than imported statically.
 * toolHandler.ts dispatches each call through this table.
 *
 * A stdio client times the server from spawn to the `initialize` reply (Claude
 * Code gives it 30 s), and ESM loads every static import before the entry
 * point's first line runs. Imported statically by toolHandler.ts, these modules
 * and their dependencies (MSAL, the XML builders, …) were about 750 of the
 * 1,400 files Node read before it could answer. Warm, that was two seconds. On
 * the first start after a reboot every file is a cold disk read plus an
 * antivirus scan, and the handshake took 10–35 s: the server came up
 * disconnected about once a day. `tools/list` needs only the schemas
 * (src/server/toolSchemas), so the handshake does not wait for these any more,
 * and preloadToolModules() loads them right after it, so the first call does
 * not pay for them either.
 *
 * Keep tool implementations out of the static imports of toolHandler.ts and of
 * this file: tests/server/startupImportGraph.test.ts fails when one comes back.
 */
export const toolModules = {
  searchUnified: () => import('./analysis/searchUnified.js'),
  getObjectInfo: () => import('./readers/getObjectInfo.js'),
  findReferences: () => import('./analysis/findReferences.js'),
  getMethod: () => import('./readers/getMethod.js'),
  analyzeCode: () => import('./analysis/analyzeCode.js'),
  d365foFile: () => import('./d365foFile.js'),
  labels: () => import('./labels.js'),
  objectPatterns: () => import('./knowledge/objectPatterns.js'),
  generateObject: () => import('./generateObject.js'),
  suggestEdt: () => import('./smart/suggestEdt.js'),
  securityInfo: () => import('./readers/securityInfo.js'),
  extensionInfo: () => import('./readers/extensionInfo.js'),
  getKnowledge: () => import('./knowledge/getKnowledge.js'),
  validateObjectNaming: () => import('./analysis/validateObjectNaming.js'),
  verifyD365Project: () => import('./sdlc/verifyD365Project.js'),
  updateSymbolIndex: () => import('./sdlc/updateSymbolIndex.js'),
  buildProject: () => import('./sdlc/buildProject.js'),
  dbSync: () => import('./sdlc/dbSync.js'),
  runBpCheck: () => import('./sdlc/runBpCheck.js'),
  axdbSql: () => import('./sdlc/axdbSql.js'),
  traceD365fo: () => import('./sdlc/traceD365fo.js'),
  tfvc: () => import('./sdlc/tfvcTool.js'),
  sysTestRunner: () => import('./sdlc/sysTestRunner.js'),
  reviewWorkspaceChanges: () => import('./sdlc/reviewWorkspaceChanges.js'),
  undoLastModification: () => import('./sdlc/undoLastModification.js'),
  validateCode: () => import('./analysis/validateCode.js'),
  prepare: () => import('./prepare/prepare.js'),
  getWorkspaceInfo: () => import('./readers/getWorkspaceInfo.js'),
} as const;

/**
 * Load every tool implementation in the background. Stdio calls it once the
 * client has the `initialize` reply, so the module load happens while the
 * client is idle instead of inside the first tool call. HTTP calls it right after
 * listen. Never rejects: a module that fails to load is reported here, and the
 * call that needs it imports it again — which may fail the same way, since Node
 * caches a module that failed to evaluate.
 */
export async function preloadToolModules(): Promise<void> {
  // One at a time: the point is to stay out of the way of the requests the
  // client is sending meanwhile, not to finish first.
  for (const load of Object.values(toolModules)) {
    try {
      await load();
    } catch (err) {
      console.error(`[toolModules] Tool module preload failed: ${err}`);
    }
  }
}
