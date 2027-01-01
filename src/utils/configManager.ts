/**
 * MCP Configuration Manager
 * Loads and provides access to .mcp.json configuration
 */

import { existsSync, realpathSync } from 'fs';
import * as path from 'path';
import { findDescriptorPath } from '../metadata/modelDescriptor.js';
import * as os from 'os';
import { AsyncLocalStorage } from 'node:async_hooks';
import { autoDetectD365Project, detectD365Project, scanAllD365Projects, extractModelNameFromProject, detectGitBranch, isMicrosoftDemoModel, distinctCustomModels, type D365ProjectInfo } from './workspaceDetector.js';
import { registerCustomModel } from './modelClassifier.js';
import { additionalMetadataRoots } from './additionalMetadataPaths.js';
import { scanDescriptors } from '../metadata/modelInventory.js';
import { XppConfigProvider, type XppEnvironmentConfig } from './xppConfigProvider.js';
import { FALLBACK_PACKAGES_ROOT, findPackagesRoot, warmPackagesRoots } from './packagesRoot.js';
import { debugLog } from './logger.js';
import {
  recordDetectionSuccess, reportUnresolvedDetection, resetWorkspaceDetectionStatus,
} from './workspaceDetectionStatus.js';
import { readText } from './textFile.js';

export interface McpContext {
  workspacePath?: string;
  packagePath?: string;
  modelName?: string;               // Explicit model name — overrides workspacePath-based detection
  customPackagesPath?: string;      // UDE: custom X++ root (ModelStoreFolder)
  microsoftPackagesPath?: string;   // UDE: Microsoft X++ root (FrameworkDirectory)
  projectPath?: string;
  solutionPath?: string;
  devEnvironmentType?: 'auto' | 'traditional' | 'ude';
  bridgeLogFile?: string;           // Path to bridge diagnostic log file (append mode)
}

export interface McpConfig {
  /** Top-level context — preferred location (avoids VS 2022 treating it as an MCP server). */
  context?: McpContext;
  servers: {
    [key: string]: any;
    /** @deprecated Put context at top level instead. Kept for backward compatibility. */
    context?: McpContext;
  };
}

/**
 * Resolve the actual on-disk casing of a path.
 * On Windows the filesystem is case-insensitive but VS Code and Copilot compare
 * paths case-sensitively, causing "Couldn't find file" errors when casing in
 * .mcp.json / .rnrproj differs from the real directory name (e.g. AOSService vs AosService).
 * Falls back to the original string when the path does not exist yet.
 */
function normalizePath(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
}

/** Two spellings of one project file — case-insensitively on Windows, as its paths are. */
function sameProjectPath(a: string, b: string): boolean {
  const x = path.normalize(a);
  const y = path.normalize(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

class ConfigManager {
  private config: McpConfig | null = null;
  private configPath: string;
  private runtimeContext: Partial<McpContext> = {};
  // Guards one-time registration of configured custom models in ensureLoaded().
  private configuredModelsRegistered = false;
  /**
   * Per-request context storage — isolates each HTTP request's workspace path
   * from concurrent requests. Populated via runWithRequestContext() in transport.ts.
   * Takes priority over runtimeContext in getContext().
   */
  private requestContextStorage = new AsyncLocalStorage<Partial<McpContext>>();
  private autoDetectedProject: D365ProjectInfo | null = null;
  private autoDetectionAttempted: boolean = false;
  // Auto-detection results cached per workspace path.
  private autoDetectionCache = new Map<string, D365ProjectInfo | null>();
  // All projects found by the D365FO_SOLUTIONS_PATH scan. Solution switching and
  // matchProjectForWorkspace() read this, and both need the full picture across
  // every solution — so nothing else may write to it.
  private allDetectedProjects: D365ProjectInfo[] = [];
  // The .rnrproj files sitting in the WORKSPACE when auto-detection could not pick
  // one of them. Kept apart from allDetectedProjects above: sharing one field made
  // a populated candidate list look like a completed solutions-path scan, which
  // both suppressed that scan and let its "use the first project found" fallback
  // adopt an arbitrary workspace .rnrproj — the very bug this branch removes.
  private workspaceProjectCandidates: D365ProjectInfo[] = [];
  // Monotonically-increasing counter identifying each background detection call;
  // a scan whose generation is stale by the time it finishes is discarded so it
  // can't overwrite a more recent, more specific scan's result.
  private detectionGeneration = 0;
  // Resolves once the D365FO_SOLUTIONS_PATH eager scan completes; awaited by
  // setRuntimeContextFromRoots() before matchProjectForWorkspace() runs.
  private allDetectedProjectsReady: Promise<void> | null = null;
  // Promise for the in-progress background autoDetectProject() call, awaited by
  // getWorkspaceInfoDiagnostics() when autoDetectedProject is still null.
  private detectionInProgress: Promise<void> | null = null;
  /** A .rnrproj scan is running right now (set for the whole of autoDetectProject's work). */
  private projectScanRunning = false;
  private xppConfigProvider: XppConfigProvider | null = null;
  private xppConfig: XppEnvironmentConfig | null = null;
  // The one load of the XPP config. Every caller awaits this promise, so a call
  // that arrives while the load is still running waits for it instead of reading
  // xppConfig while it is still null.
  private xppConfigLoad: Promise<void> | null = null;
  // Set while a TOOL call (get_workspace_info projectName/projectPath) has moved the
  // active project off the model this workspace itself resolved to. `anchorModel` is
  // that original model and it survives further switches — see getWriteAnchorModel().
  private toolForcedProject: { anchorModel: string; forcedModel: string } | null = null;
  /** The .rnrproj forceProject() last activated — see getServerDetectedProject(). */
  private lastForcedProjectPath: string | null = null;
  /**
   * The project detection itself found, as forceProject() saw it before switching.
   * Activating THAT one through a tool call (an agent "confirming" its project) is
   * not a caller's choice, so it keeps the solution root detection gave it.
   */
  private serverDetectedProjectPath: string | null = null;
  // The sources available the last time detection ran, and whether the retry that
  // a change in them buys has been spent — see ensureProjectDetection().
  private lastDetectionFingerprint: string | null = null;
  private detectionRetried = false;
  // Model conflicts already printed, keyed by (configured, detected, project) —
  // re-detections of the same workspace must not repeat the same warning.
  private reportedModelConflicts = new Set<string>();

  constructor(configPath?: string) {
    // Default to .mcp.json in current directory or parent directories
    this.configPath = configPath || this.findConfigFile();
  }

  /**
   * Start scanning D365FO_SOLUTIONS_PATH immediately at startup (fire-and-forget).
   * Stores a Promise so setRuntimeContextFromRoots() can await it, guaranteeing
   * allDetectedProjects is populated before the first roots/list notification.
   * Safe to call multiple times; subsequent calls are no-ops.
   */
  initEagerScan(): void {
    const solutionsRoot = process.env.D365FO_SOLUTIONS_PATH;
    if (!solutionsRoot || this.allDetectedProjectsReady) return;

    debugLog(`[ConfigManager] 🔍 Eager project scan starting: ${solutionsRoot}`);
    this.allDetectedProjectsReady = (async () => {
      try {
        const all = await scanAllD365Projects(solutionsRoot);
        if (all.length > 0) {
          this.allDetectedProjects = all;
          // Group by model for a compact summary; gated behind DEBUG_LOGGING.
          const byModel = new Map<string, string[]>();
          for (const p of all) {
            const list = byModel.get(p.modelName) ?? [];
            if (p.projectPath) list.push(p.projectPath);
            byModel.set(p.modelName, list);
          }
          debugLog(
            `[ConfigManager] 🔍 Eager scan complete: ${all.length} project(s) across ${byModel.size} model(s)`
          );
          for (const [model, paths] of byModel) {
            debugLog(`   ${model}: ${paths.length} project(s)  (first: ${paths[0]})`);
          }
        } else {
          debugLog(`[ConfigManager] 🔍 Eager scan: no projects found under ${solutionsRoot}`);
        }
      } catch (err) {
        console.error(`[ConfigManager] 🔍 Eager scan failed:`, err);
      }
    })();
  }

  /**
   * Auto-detect D365FO project from workspace.
   * Called automatically when projectPath/solutionPath is requested but not configured.
   * Results are cached per workspace path.
   */
  private async autoDetectProject(workspacePath?: string, generation?: number): Promise<void> {
    if (this.autoDetectionAttempted) {
      return; // Only attempt once per workspace
    }
    this.projectScanRunning = true;
    try {
      await this.runProjectDetection(workspacePath, generation);
    } finally {
      this.projectScanRunning = false;
    }
  }

  /** The body of autoDetectProject; its synchronous start marks the attempt before any await. */
  private async runProjectDetection(workspacePath?: string, generation?: number): Promise<void> {
    this.autoDetectionAttempted = true;
    this.lastDetectionFingerprint = this.detectionSourceFingerprint(workspacePath);

    // .rnrproj files only exist on Windows D365FO VMs — skip scan on Azure/Linux
    if (process.platform !== 'win32') {
      console.error('[ConfigManager] Non-Windows platform — skipping .rnrproj auto-detection');
      this.autoDetectionCache.set(workspacePath || 'default', null);
      return;
    }

    const cacheKey = workspacePath || 'default';
    if (this.autoDetectionCache.has(cacheKey)) {
      this.autoDetectedProject = this.autoDetectionCache.get(cacheKey) || null;
      if (this.autoDetectedProject) {
        debugLog(`[ConfigManager] ⚡ Using cached auto-detection for: ${cacheKey}`);
      }
      return;
    }

    debugLog('[ConfigManager] Auto-detecting D365FO project from workspace...');

    // Try to detect from provided workspace path or current directory
    let detectedProject = await autoDetectD365Project(workspacePath);

    // Fallback: if no .rnrproj was found (workspace is the MCP server dir, not the D365FO solution),
    // scan the configured packagePath directly.
    // In standard D365FO layout the .rnrproj lives inside:
    //   PackagesLocalDirectory\<package>\<model>\<model>.rnrproj
    if (!detectedProject?.projectPath) {
      const packagePathHint =
        this.runtimeContext.packagePath ||
        this.config?.servers?.context?.packagePath;

      if (packagePathHint) {
        // When the workspace already named the model, its .rnrproj can only be in
        // that model's package: scan it, not every package. The whole root is
        // hundreds of packages — 7.5 s on the dev VM, for a project that is not
        // there when the workspace is the package folder itself. The package is the
        // one whose descriptor declares the model, not a folder named after it:
        // the two names differ for an ISV model (#1086).
        const modelPackage = detectedProject?.modelName
          ? findDescriptorPath(packagePathHint, detectedProject.modelName)?.packageName
          : undefined;
        const scanRoot = modelPackage ? path.join(packagePathHint, modelPackage) : packagePathHint;
        debugLog(`[ConfigManager] No .rnrproj in workspace — scanning packagePath: ${scanRoot}`);
        const pkgScan = await detectD365Project(scanRoot, 4);
        if (pkgScan?.projectPath) {
          detectedProject = {
            ...pkgScan,
            // Prefer model name already resolved via Priority 4 (from PackagesLocalDirectory regex)
            modelName: detectedProject?.modelName || pkgScan.modelName,
            packagePath: packagePathHint,
            detectionSource: 'the configured packagePath',
          };
          debugLog(`[ConfigManager] ✅ Found .rnrproj via packagePath scan: ${pkgScan.projectPath}`);
        } else {
          debugLog(`[ConfigManager] No .rnrproj found in packagePath either`);
        }
      }
    }

    // No projectPath resolved — either the workspace is ambiguous (several .rnrproj,
    // none unambiguously "the" one) or nothing was found. Record every candidate so
    // callers that need a project (addToProject, get_workspace_info) can name the
    // real alternatives instead of a generic "could not resolve". Only runs on this
    // failure path, once per workspace, and into its own field: allDetectedProjects
    // belongs to the solutions-path scan below, which must neither be skipped
    // because this list is non-empty nor draw its fallback project from it.
    if (!detectedProject?.projectPath && workspacePath) {
      const candidates = await scanAllD365Projects(workspacePath);
      if (candidates.length > 0) {
        this.workspaceProjectCandidates = candidates;
        console.error(
          `[ConfigManager] No project auto-selected — ${candidates.length} candidate(s) in workspace: ` +
          candidates.map(c => c.modelName).join(', ')
        );
      }
    }

    // Store in cache (PERFORMANCE FIX)
    this.autoDetectionCache.set(cacheKey, detectedProject);

    // Guard: if a newer setRuntimeContext call has already started a fresher detection,
    // discard this (now stale) result so we never overwrite a more recent correct answer.
    const isStale = generation !== undefined && generation < this.detectionGeneration;
    if (isStale) {
      // Benign race-guard: a newer detection (e.g. roots/list arriving after the
      // initial workspace seed) superseded this one, so we discard the stale result.
      // Expected during normal startup — gated behind DEBUG_LOGGING so it doesn't
      // surface as a client-facing warning.
      debugLog(`[ConfigManager] ⚠️ Stale workspace detection (gen ${generation} < current ${this.detectionGeneration}) — skipping project assignment`);
      // Do NOT return early: D365FO_SOLUTIONS_PATH scan below must still run so
      // that allDetectedProjects is populated for future matchProjectForWorkspace calls.
    } else if (detectedProject) {
      this.autoDetectedProject = detectedProject;
      this.announceDetectedProject(detectedProject, 'workspace auto-detection');
      // Recorded here rather than at each route's own return: this is the point
      // the result survives the staleness guard and becomes the answer.
      recordDetectionSuccess(
        detectedProject.detectionSource ?? 'workspace auto-detection',
        detectedProject.modelName,
        detectedProject.projectPath ?? null,
      );
      // ✨ Register the auto-detected model as custom
      registerCustomModel(detectedProject.modelName);
    } else {
      // Not a warning: the D365FO_SOLUTIONS_PATH scan below still runs, and
      // .mcp.json may name the model outright. reportUnresolvedDetection() warns
      // once nothing has resolved it and a caller actually needs one (#833).
      debugLog('[ConfigManager] No .rnrproj found in the workspace pass');
    }

    // Scan D365FO_SOLUTIONS_PATH for all available projects (for solution-switching support).
    // ALWAYS runs — even on stale scans — because allDetectedProjects must be ready for
    // matchProjectForWorkspace() which is called from setRuntimeContextFromRoots().
    const solutionsRoot = process.env.D365FO_SOLUTIONS_PATH;
    if (solutionsRoot) {
      // Skip re-scan if initEagerScan() already populated the list (avoids duplicate log output).
      const needsScan = this.allDetectedProjects.length === 0;
      if (needsScan) {
        const all = await scanAllD365Projects(solutionsRoot);
        if (all.length > 0) {
          this.allDetectedProjects = all;
          const byModel = new Map<string, number>();
          for (const p of all) byModel.set(p.modelName, (byModel.get(p.modelName) ?? 0) + 1);
          debugLog(
            `[ConfigManager] Found ${all.length} project(s) across ${byModel.size} model(s) under D365FO_SOLUTIONS_PATH`
          );
        }
      }
      const all = this.allDetectedProjects;
      // Re-check staleness: time has passed since the initial check above.
      const isNowStale = generation !== undefined && generation < this.detectionGeneration;
      // Use first found as primary if workspace detection yielded nothing and scan is current.
      // Skip Microsoft demo/tutorial model names (e.g. FleetManagement) — these appear when
      // a developer creates a new VS project and leaves the default model name unchanged.
      // Prefer the first custom (non-demo) model; only fall back to demo models when that
      // is ALL that was found (unusual, but possible in purely tutorial repos).
      // A model the user configured decides which projects may be picked at all. The
      // scan used to take the first project in disk order: a projects folder that
      // also holds one stray project of another model (a mis-set <Model>, a build
      // project) had that project selected as THE project, its model registered as
      // custom, and every new object of the configured model registered into it —
      // which fails that project's build. No project of the configured model under
      // the root means nothing is picked; the configured name still sets the model.
      const configuredModel = this.configuredModelName()?.toLowerCase();
      const candidates = configuredModel
        ? all.filter(p => p.modelName.toLowerCase() === configuredModel)
        : all;
      if (configuredModel && candidates.length === 0 && all.length > 0) {
        console.error(
          `[ConfigManager] ⚠️ No project under D365FO_SOLUTIONS_PATH builds the configured model ` +
          `"${this.configuredModelName()}" — none auto-selected. Pass projectName/projectPath to target one.`
        );
      }
      if (candidates.length > 0 && !this.autoDetectedProject && !isNowStale) {
        const primary = candidates.find(p => !isMicrosoftDemoModel(p.modelName)) ?? candidates[0];
        if (isMicrosoftDemoModel(primary.modelName)) {
          console.error(
            `[ConfigManager] ⚠️ All detected projects are Microsoft demo models — using "${primary.modelName}" as fallback.`,
            `This usually means the VS project wizard default model was not changed.`,
          );
        }
        // The scan root can hold several custom models — a solution folder with
        // dozens of .rnrproj is the ordinary shape, not the exception. Which one
        // `primary` lands on is disk order, so say out loud that the model was a
        // PICK and name what else was there. Deliberately not a refusal: for the
        // many workspaces whose only model source IS this scan, withholding the
        // model would break detection outright, and get_workspace_info already
        // lists every project with the projectName to switch by.
        const scannedModels = distinctCustomModels(all.map(p => p.modelName));
        if (scannedModels.length > 1 && !configuredModel) {
          const shown = scannedModels.slice(0, 6).join(', ');
          console.error(
            `[ConfigManager] ⚠️ D365FO_SOLUTIONS_PATH holds ${scannedModels.length} custom models ` +
            `(${shown}${scannedModels.length > 6 ? ', …' : ''}) — "${primary.modelName}" was picked by scan ` +
            `order, not by intent. Set modelName in .mcp.json, or pass projectName/projectPath, to target another.`
          );
        }
        // Several .rnrproj files can share one model (a multi-project D365FO solution).
        // Silently pinning projectPath to whichever one happened to scan first meant
        // writes landed in an arbitrary project the caller never asked for. Mirror the
        // ambiguousProjects pattern above (line ~242): the model is still known, but
        // projectPath is left unset so a project-registering call must name one explicitly.
        const sameModelProjects = all.filter(p => p.modelName === primary.modelName);
        if (sameModelProjects.length > 1) {
          // Keep every field the scan actually resolved and drop only what is now a
          // guess. solutionPath survives when all candidates agree on one folder —
          // it is a real fact about the model then, and getSolutionPath() consumers
          // (createLabel, createD365File) lose nothing they were entitled to. When
          // they disagree it is as much a guess as projectPath, so it goes too.
          const solutionPaths = new Set(
            sameModelProjects.map(p => p.solutionPath).filter((p): p is string => !!p)
          );
          this.autoDetectedProject = {
            ...primary,
            projectPath: undefined,
            solutionPath: solutionPaths.size === 1 ? [...solutionPaths][0] : undefined,
            ambiguousProjects: sameModelProjects
              .map(p => p.projectPath)
              .filter((p): p is string => !!p),
          };
          console.error(
            `[ConfigManager] ⚠️ ${sameModelProjects.length} projects share model "${primary.modelName}" under D365FO_SOLUTIONS_PATH — ` +
            `model resolved, but no project auto-selected. Pass projectName/projectPath explicitly to target one.`
          );
        } else {
          this.autoDetectedProject = primary;
          this.announceDetectedProject(primary, 'the D365FO_SOLUTIONS_PATH scan');
        }
        registerCustomModel(primary.modelName);
        // The project that was deliberately NOT selected is not the one detection
        // resolved: reporting it here made `doctor` print a projectPath alongside a
        // get_workspace_info that says "(not selected)". Report what actually won.
        recordDetectionSuccess(
          'the D365FO_SOLUTIONS_PATH scan',
          primary.modelName,
          this.autoDetectedProject.projectPath ?? null,
        );
      }
    }
  }

  /**
   * The detection sources available right now, as a comparable string.
   *
   * A first pass that ran before the workspace roots / packagePath arrived looked
   * at strictly less than a later one would — that is the race behind the boot
   * warning (#833). A change in this fingerprint is what makes a retry worth the
   * filesystem scan; an unchanged one would repeat the same walk for the same
   * answer.
   */
  private detectionSourceFingerprint(workspacePath?: string): string {
    const ctx = this.config?.servers?.context;
    return JSON.stringify([
      workspacePath ?? null,
      this.runtimeContext.workspacePath ?? null,
      this.runtimeContext.packagePath ?? null,
      this.runtimeContext.projectPath ?? null,
      ctx?.workspacePath ?? null,
      ctx?.packagePath ?? null,
      ctx?.projectPath ?? null,
      ctx?.modelName ?? null,
      process.env.D365FO_SOLUTIONS_PATH ?? null,
      this.allDetectedProjects.length,
    ]);
  }

  /**
   * Run workspace detection if it has not run yet, and re-run it once when the
   * first pass came up empty and a source it needs has appeared since.
   *
   * The first pass fires roughly two seconds into startup, before the bridge and
   * the workspace roots are up; treating its result as final is what made the
   * server report "could not auto-detect" for a workspace it went on to resolve
   * moments later (#833). Only when the retry has also failed — and a caller
   * actually needs a project — is the warning emitted.
   */
  private async ensureProjectDetection(workspacePath?: string): Promise<void> {
    if (!this.autoDetectionAttempted) {
      await this.autoDetectProject(workspacePath);
    } else if (
      !this.autoDetectedProject &&
      !this.detectionRetried &&
      this.lastDetectionFingerprint !== null &&
      this.detectionSourceFingerprint(workspacePath) !== this.lastDetectionFingerprint
    ) {
      this.detectionRetried = true;
      this.autoDetectionAttempted = false;
      this.autoDetectionCache.delete(workspacePath || 'default');
      debugLog('[ConfigManager] Re-running workspace detection — sources have come up since the first pass');
      await this.autoDetectProject(workspacePath);
    }

    // A model named in .mcp.json (or D365FO_MODEL_NAME) settles the question just
    // as well as a scan does — recorded so `doctor` reports THAT as the source
    // that won, rather than an unresolved detection nothing was waiting for.
    if (!this.autoDetectedProject) {
      const configured = this.getModelNameWithSource();
      if (configured.modelName) {
        recordDetectionSuccess(configured.source, configured.modelName, this.runtimeContext.projectPath ?? null);
      } else {
        reportUnresolvedDetection();
      }
    }
  }

  /**
   * A project was resolved. The routine outcome goes to the debug log; only a
   * CONFLICT is printed unconditionally.
   *
   * VS Code shows every stderr line as [warning], so the four-line
   * "Auto-detection successful" block read as four warnings on every start —
   * on every machine, working or not — while the one line that mattered, the
   * configured model disagreeing with the project the scan picked, was never
   * printed at all. `get_workspace_info` and `d365fo-mcp doctor` still report
   * the full resolution with its source; DEBUG_LOGGING=true restores the lines.
   */
  private announceDetectedProject(detected: D365ProjectInfo, via: string): void {
    debugLog(`[ConfigManager] ✅ Project resolved via ${via}:`);
    debugLog(
      detected.ambiguousProjects
        ? `   ProjectPath: (not auto-selected — ${detected.ambiguousProjects.length} candidates share this model; pass projectPath explicitly)`
        : `   ProjectPath: ${detected.projectPath}`
    );
    debugLog(`   ModelName: ${detected.modelName}`);
    debugLog(`   SolutionPath: ${detected.solutionPath}`);
    if (detected.detectionSource) debugLog(`   Source: ${detected.detectionSource}`);
    this.warnOnModelConflict(detected);
  }

  /**
   * The model the USER named — D365FO_MODEL_NAME or modelName in the config file —
   * not one detected from the workspace.
   */
  private configuredModelName(): string | undefined {
    const fileContext = this.config?.context || this.config?.servers?.context || null;
    return process.env.D365FO_MODEL_NAME?.trim() || fileContext?.modelName?.trim() || undefined;
  }

  /**
   * The one detection outcome worth a warning: the model named in static
   * configuration (D365FO_MODEL_NAME / .mcp.json) is not the model of the
   * project the workspace scan resolved.
   *
   * The two are consumed by different priority chains — getModelName() takes
   * the configured name, getProjectPath() falls through to the detected project
   * when none is configured — so this is exactly the state where writes target
   * one model and new files are registered into a project of another. Silent
   * when a projectPath is configured too: the detected project is then unused
   * and the disagreement has no effect. Printed once per distinct conflict.
   */
  private warnOnModelConflict(detected: D365ProjectInfo): void {
    const fileContext = this.config?.context || this.config?.servers?.context || null;
    const envModel = process.env.D365FO_MODEL_NAME?.trim();
    const configured = this.configuredModelName();
    if (!configured || configured.toLowerCase() === detected.modelName.toLowerCase()) return;
    if (process.env.D365FO_PROJECT_PATH || fileContext?.projectPath) return;

    const key = [configured, detected.modelName, detected.projectPath ?? ''].join('|').toLowerCase();
    if (this.reportedModelConflicts.has(key)) return;
    this.reportedModelConflicts.add(key);

    const configSource = envModel ? 'D365FO_MODEL_NAME' : '.mcp.json modelName';
    const found = detected.projectPath
      ? `the workspace project ${path.basename(detected.projectPath)}`
      : `the workspace scan (${detected.detectionSource ?? 'auto-detection'})`;
    const effect = detected.projectPath
      ? `Writes target "${configured}" while new files are registered into ${detected.projectPath}.`
      : `Writes target "${configured}"; the scanned project is ignored for the model but still supplies paths.`;
    console.error(
      `[ConfigManager] ⚠️ Model conflict: ${configSource} names "${configured}", but ${found} declares model "${detected.modelName}". ` +
      `${effect} Set projectPath to a project of "${configured}", or change modelName, so the two agree.`
    );
  }

  /**
   * Set runtime context (e.g., from GitHub Copilot workspace detection)
   * This allows dynamic context that overrides .mcp.json configuration
   * PERFORMANCE: Uses cache, only resets when workspace differs from cached value.
   */
  setRuntimeContext(context: Partial<McpContext>): void {
    const workspaceChanged = context.workspacePath &&
      context.workspacePath !== this.runtimeContext.workspacePath;
    const projectChanged = context.projectPath &&
      context.projectPath !== this.runtimeContext.projectPath;

    this.runtimeContext = { ...this.runtimeContext, ...context };

    // Only reset if workspace changed AND not in cache (PERFORMANCE FIX)
    if (workspaceChanged || projectChanged) {
      const cacheKey = context.workspacePath || context.projectPath || 'default';
      if (!this.autoDetectionCache.has(cacheKey)) {
        this.autoDetectionAttempted = false;
        this.autoDetectedProject = null;
        // A different workspace resolves to a different project — what the last
        // one detected, and the retry it was owed, say nothing about this one.
        this.detectionRetried = false;
        resetWorkspaceDetectionStatus();
        // A workspace this server has never seen — the user moved, so the write
        // anchor of the PREVIOUS workspace must not survive into this one. Left
        // standing it becomes the mirror of the bug it prevents: every write into
        // the model the new workspace actually targets gets refused, named after a
        // model the user no longer has open. Deliberately not cleared on the cache
        // branch above: that is the same workspace answering again, possibly with a
        // project forceProject() pinned to it.
        this.toolForcedProject = null;

        // Fast-path: try exact or close match against known projects.
        // Falls through to BFS only when nothing specific is found.
        if (this.allDetectedProjects.length > 0 && context.workspacePath) {
          const matched = this.matchProjectForWorkspace(context.workspacePath);
          if (matched) {
            // Increment generation so any in-flight BFS (started earlier) treats
            // its result as stale and will not overwrite this fast-path assignment.
            ++this.detectionGeneration;
            this.autoDetectedProject = matched;
            this.autoDetectionAttempted = true;
            this.autoDetectionCache.set(cacheKey, matched);
            recordDetectionSuccess('a known project matching the workspace path', matched.modelName, matched.projectPath ?? null);
            this.announceDetectedProject(matched, `a known project matching the workspace path (gen ${this.detectionGeneration})`);
            return;
          }
        }

        debugLog(`[ConfigManager] New workspace — eager auto-detect starting: ${cacheKey}`);
        // Increment generation so any previous background scan that finishes later
        // will recognise its result as stale and discard it.
        const gen = ++this.detectionGeneration;
        // Eager: kick off detection immediately (background) so the result is
        // ready in cache before the first tool call arrives.
        // Store the promise so getWorkspaceInfoDiagnostics() can await it when
        // autoDetectedProject is still null (fixes "null on first call" race).
        this.detectionInProgress = this.autoDetectProject(context.workspacePath, gen);
        this.detectionInProgress.catch(() => {});
      } else {
        // Cache hit — recycle result without re-scanning disk
        this.autoDetectedProject = this.autoDetectionCache.get(cacheKey) || null;
        this.autoDetectionAttempted = true;
        if (this.autoDetectedProject) {
          debugLog(`[ConfigManager] ⚡ Cache hit — recycled detection for: ${cacheKey}`);
        }
      }
    }
  }

  /**
   * Called by mcpServer when roots/list arrives (all roots from VS 2022 / VS Code).
   * Tries every root path to find an unambiguous project match.
   *
   * Detection order:
   *   1. Exact/contained path match (workspace IS or is INSIDE a project dir)
   *   2. Git branch name → project name substring match
   *      (handles VS 2022 sending solution root K:\repos\Contoso for ALL projects;
   *       branch feature/4105-ContosoBankPaymProposal → matches model "ContosoBank")
   *   3. BFS fallback
   */
  async setRuntimeContextFromRoots(rootPaths: string[]): Promise<void> {
    // Increment generation upfront so any in-flight BFS scan started earlier
    // will recognise its result as stale and discard it.
    const gen = ++this.detectionGeneration;

    // Await the eager D365FO_SOLUTIONS_PATH scan so allDetectedProjects is populated
    // before we try matchProjectForWorkspace (otherwise it always returns null).
    // Cap at 5 s — consistent with the timeout used in getAutoDetectedProject().
    if (this.allDetectedProjectsReady) {
      await Promise.race([
        this.allDetectedProjectsReady,
        new Promise<void>(resolve => setTimeout(resolve, 5_000)),
      ]);
    }

    // Priority 1: exact / unambiguous path match
    for (const rootPath of rootPaths) {
      const match = this.matchProjectForWorkspace(rootPath);
      if (match) {
        this.runtimeContext = { ...this.runtimeContext, workspacePath: rootPath };
        this.autoDetectedProject = match;
        this.autoDetectionAttempted = true;
        this.autoDetectionCache.set(rootPath, match);
        registerCustomModel(match.modelName);
        recordDetectionSuccess('the workspace root path', match.modelName, match.projectPath ?? null);
        // The workspace itself resolved a project — the user moved, not the agent.
        this.toolForcedProject = null;
        this.announceDetectedProject(match, `the workspace root path (gen ${gen})`);
        return;
      }
    }

    // Priority 2: git branch name → project name fuzzy match.
    // VS 2022 always sends the solution root (ancestor of ALL projects) so path
    // matching is always ambiguous. The git branch, however, usually encodes the
    // feature/project being worked on, e.g. "feature/4105-ContosoBankPaymProposal".
    if (this.allDetectedProjects.length > 0 && rootPaths.length > 0) {
      for (const rootPath of rootPaths) {
        const branch = await detectGitBranch(rootPath);
        if (branch) {
          const gitMatch = this.findProjectByBranchName(branch);
          if (gitMatch) {
            this.runtimeContext = { ...this.runtimeContext, workspacePath: rootPath };
            this.autoDetectedProject = gitMatch;
            this.autoDetectionAttempted = true;
            this.autoDetectionCache.set(rootPath, gitMatch);
            registerCustomModel(gitMatch.modelName);
            recordDetectionSuccess(`the git branch name "${branch}"`, gitMatch.modelName, gitMatch.projectPath ?? null);
            this.toolForcedProject = null;   // genuine workspace move — see above
            this.announceDetectedProject(gitMatch, `the git branch name "${branch}" (gen ${gen})`);
            return;
          }
          debugLog(`[ConfigManager] 🌿 Git branch "${branch}" — no project name match (gen ${gen})`);
          break; // only try git on the first root that has a branch
        }
      }
    }

    // Priority 3: BFS fallback — only when no cached result exists.
    // We deliberately do NOT delete the cache here: if forceProject() stored a
    // specific project for this workspace path, we want to honour that choice
    // across roots/list notifications (e.g. git branch switch that produces no
    // project-name match). The user can always call get_workspace_info with
    // projectPath to explicitly override.
    if (rootPaths.length > 0) {
      const firstPath = rootPaths[0];
      const normalizedFirst = normalizePath(firstPath);
      if (this.autoDetectionCache.has(normalizedFirst)) {
        // Use the cached (possibly user-forced) result instead of running BFS.
        const cached = this.autoDetectionCache.get(normalizedFirst);
        this.runtimeContext = { ...this.runtimeContext, workspacePath: firstPath };
        this.autoDetectedProject = cached ?? null;
        this.autoDetectionAttempted = true;
        if (cached) {
          debugLog(`[ConfigManager] ⚡ BFS skipped — cache hit for workspace: ${cached.modelName} (gen ${gen})`);
          registerCustomModel(cached.modelName);
        }
        return;
      }
      debugLog(`[ConfigManager] Roots ambiguous (gen ${gen}) — BFS fallback on: ${firstPath}`);
      // Nothing cached for this root: it is a workspace this server has not resolved
      // before, and BFS is about to resolve it from scratch. Same reasoning as the
      // new-workspace branch of setRuntimeContext — an anchor from the previous
      // workspace would refuse writes into the model this one targets.
      this.toolForcedProject = null;
      // If stored workspace already equals firstPath, setRuntimeContext sees
      // workspaceChanged=false and skips detection — prevent that.
      if (this.runtimeContext.workspacePath === firstPath) {
        this.runtimeContext = { ...this.runtimeContext, workspacePath: undefined };
      }
      this.autoDetectionAttempted = false;
      this.autoDetectedProject = null;
      this.setRuntimeContext({ workspacePath: firstPath });
    }
  }

  /**
   * Find the project whose model name appears as a substring of the git branch name.
   * Prefer the LONGEST match to avoid short-prefix false positives
   * (e.g. "Con" would match everything; "ContosoBank" is more specific than "Contoso").
   *
   * Examples:
   *   branch "feature/4105-ContosoBankPaymProposal"  → model "ContosoBank"  (prefix of "ContosoBankPaymProposal")
   *   branch "feature/ContosoEDS-cleanup"             → model "ContosoEDS"
   */
  private findProjectByBranchName(branchName: string): D365ProjectInfo | null {
    const lowerBranch = branchName.toLowerCase();
    let bestMatch: D365ProjectInfo | null = null;
    let bestMatchLength = 0;

    for (const project of this.allDetectedProjects) {
      const lowerModel = project.modelName.toLowerCase();
      // Require at least 4 characters to avoid accidental single-letter matches
      if (lowerModel.length >= 4 && lowerBranch.includes(lowerModel) && lowerModel.length > bestMatchLength) {
        bestMatch = project;
        bestMatchLength = lowerModel.length;
      }
    }

    if (bestMatch) {
      debugLog(`[ConfigManager] 🌿 Branch "${branchName}" → longest model match: "${bestMatch.modelName}" (${bestMatchLength} chars)`);
    }
    return bestMatch;
  }

  /**
   * Find the single unambiguous project that corresponds to a workspace path.
   * Returns null when:
   *   - no known projects (allDetectedProjects is empty)
   *   - workspace is a BROAD ancestor that contains MULTIPLE projects (ambiguous)
   *
   * Only returns a project when the match is specific:
   *   a) workspace == project directory (exact)
   *   b) workspace is INSIDE the project directory (workspace is a sub-folder)
   *   c) workspace is DIRECT parent of EXACTLY ONE project (unambiguous ancestor)
   */
  private matchProjectForWorkspace(workspacePath: string): D365ProjectInfo | null {
    if (!this.allDetectedProjects.length) return null;

    const normalizedWp = path.normalize(workspacePath).toLowerCase();

    // Priority A: workspace IS or is INSIDE a project directory
    // (most specific — unambiguous by definition)
    for (const p of this.allDetectedProjects) {
      if (!p.projectPath) continue;
      const projectDir = path.normalize(path.dirname(p.projectPath)).toLowerCase();
      if (normalizedWp === projectDir || normalizedWp.startsWith(projectDir + path.sep)) {
        return p;
      }
    }

    // Priority B: workspace is an ancestor — but only if EXACTLY ONE project lives under it
    const children = this.allDetectedProjects.filter(p => {
      if (!p.projectPath) return false;
      const projectDir = path.normalize(path.dirname(p.projectPath)).toLowerCase();
      return projectDir.startsWith(normalizedWp + path.sep);
    });

    if (children.length === 1) {
      debugLog(`[ConfigManager] Single project under workspace — using: ${children[0].modelName}`);
      return children[0];
    }

    if (children.length > 1) {
      // Priority C: D365FO convention — the "primary" project in a solution folder
      // usually has the SAME NAME as the solution folder itself.
      // e.g. VS 2022 sends root "ContosoCore - FeatureManagement/" which contains
      // ContosoReports - FeatureManagement/, ContosoCore - FeatureManagement/, …
      // → prefer the project whose own folder name matches the workspace base name.
      const wpBase = path.basename(workspacePath).toLowerCase();
      const nameMatch = children.find(p => {
        const projectFolderName = path.basename(path.dirname(p.projectPath!)).toLowerCase();
        return projectFolderName === wpBase;
      });
      if (nameMatch) {
        debugLog(`[ConfigManager] ⚡ Solution-name match (${children.length} candidates): ${nameMatch.modelName}`);
        return nameMatch;
      }
      console.error(`[ConfigManager] Workspace is ancestor of ${children.length} projects — ambiguous, not switching`);
    }

    return null;
  }

  /**
   * Clear runtime context
   */
  clearRuntimeContext(): void {
    this.runtimeContext = {};
  }

  /**
   * Find .mcp.json file.
   * Priority:
   * 1. MCP_CONFIG_PATH env var (explicit override)
   * 2. User home directory — single canonical config location (~/.mcp.json)
   * 3. Current directory and up to 5 parent directories (project-specific override, rare)
   * 4. Current directory fallback (file may not exist yet)
   */
  private findConfigFile(): string {
    // Step 1: Explicit override via MCP_CONFIG_PATH env var
    const envConfigPath = process.env.MCP_CONFIG_PATH;
    if (envConfigPath && existsSync(envConfigPath)) {
      console.error(`[ConfigManager] Using MCP_CONFIG_PATH: ${envConfigPath}`);
      return envConfigPath;
    }

    // Step 2: User home directory — primary location, use os.homedir() which is reliable
    // even when USERPROFILE / HOME env vars are not set in the server process.
    const homeDir = os.homedir();
    if (homeDir) {
      const homeConfigPath = path.join(homeDir, '.mcp.json');
      try {
        if (existsSync(homeConfigPath)) {
          console.error(`[ConfigManager] Using config from home directory: ${homeConfigPath}`);
          return homeConfigPath;
        }
      } catch {
        // Continue searching
      }
    }

    // Step 3: Search in current directory and parent directories (project-specific override)
    let currentDir = process.cwd();
    const maxDepth = 5;
    let depth = 0;

    while (depth < maxDepth) {
      const configPath = path.join(currentDir, '.mcp.json');
      try {
        if (existsSync(configPath)) {
          console.error(`[ConfigManager] Using project config: ${configPath}`);
          return configPath;
        }
      } catch {
        // Continue searching
      }

      const parentDir = path.dirname(currentDir);
      if (parentDir === currentDir) {
        break; // Reached root
      }
      currentDir = parentDir;
      depth++;
    }

    // Step 4: Fallback to current directory (file may not exist yet)
    return path.join(process.cwd(), '.mcp.json');
  }

  /**
   * Load configuration from .mcp.json file.
   * Idempotent — skips re-reading if config is already loaded.
   * Call ensureLoaded() for lazy initialization.
   */
  async load(): Promise<McpConfig | null> {
    if (this.config) {
      return this.config; // Already loaded — skip
    }
    try {
      console.error(`[ConfigManager] Loading config from: ${this.configPath}`);
      const content = await readText(this.configPath);
      this.config = JSON.parse(content);
      console.error('[ConfigManager] Config loaded successfully');
      return this.config;
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        // .mcp.json is optional — not present on Azure/cloud deployments, only on local Windows VM.
        console.error(`[ConfigManager] .mcp.json not found at ${this.configPath} — running without local config (expected on Azure)`);
      } else {
        console.error('[ConfigManager] Failed to load .mcp.json:', error);
      }
      return null;
    }
  }

  /**
   * Ensure config is loaded — lazy initializer.
   * Safe to call multiple times; loads only once.
   */
  async ensureLoaded(): Promise<void> {
    await this.load();

    // Settle the drive scan HERE, where waiting is free, rather than inside the
    // synchronous getPackagePath() further down the same request. Both end up
    // at the same cached answer; the difference is that a disconnected mapped
    // drive costs its SMB timeout on the threadpool instead of on the event
    // loop. Resolves immediately once warm, which it is after the first call.
    await warmPackagesRoots();

    // Register the explicitly-configured target model exactly once. The target
    // model resolved from configuration (D365FO_MODEL_NAME env var or a modelName
    // key in .mcp.json) is custom by definition.
    // Registering it here makes isCustomModel() deterministic regardless of call
    // ordering — without it, a long model name whose ISV prefix is only an
    // abbreviation (e.g. prefix "CR" for "ContosoRobotics") is misclassified as a
    // Microsoft standard model until some later operation happens to register it.
    if (!this.configuredModelsRegistered) {
      this.configuredModelsRegistered = true;
      // The models of the read-only roots are custom because of where they are, on UDE and
      // on a traditional VM alike.
      for (const root of additionalMetadataRoots()) this.registerCustomRootModels(root);

      const configuredModel = this.getContext()?.modelName?.trim();
      if (configuredModel) {
        registerCustomModel(configuredModel);
      }

      // CUSTOM_MODELS entries are deliberately NOT registered. isCustomModel()
      // matches the live list itself (literals and wildcards, case-insensitive),
      // and the registry is add-only: a literal copied into it here would stay
      // custom after the user took it off the list (see reloadCustomModels).
    }
  }

  /**
   * Get context configuration
   * Merges .mcp.json config with runtime context (runtime takes priority)
   */
  getContext(): McpContext | null {
    // Prefer top-level context (doesn't clash with VS 2022 server discovery).
    // Fall back to servers.context for backward compatibility.
    const fileContext = this.config?.context || this.config?.servers?.context || null;

    // Environment variables (D365FO_* prefix) — safe in .mcp.json env{} blocks
    // because VS 2022 passes them to the server subprocess without side effects.
    const envContext: Partial<McpContext> = {};
    if (process.env.D365FO_WORKSPACE_PATH)          envContext.workspacePath          = process.env.D365FO_WORKSPACE_PATH;
    if (process.env.D365FO_PACKAGE_PATH)             envContext.packagePath             = process.env.D365FO_PACKAGE_PATH;
    if (process.env.D365FO_MODEL_NAME)               envContext.modelName               = process.env.D365FO_MODEL_NAME;
    if (process.env.D365FO_CUSTOM_PACKAGES_PATH)     envContext.customPackagesPath      = process.env.D365FO_CUSTOM_PACKAGES_PATH;
    if (process.env.D365FO_MICROSOFT_PACKAGES_PATH)  envContext.microsoftPackagesPath   = process.env.D365FO_MICROSOFT_PACKAGES_PATH;
    if (process.env.D365FO_PROJECT_PATH)             envContext.projectPath             = process.env.D365FO_PROJECT_PATH;
    if (process.env.D365FO_SOLUTION_PATH)            envContext.solutionPath            = process.env.D365FO_SOLUTION_PATH;
    if (process.env.D365FO_DEV_ENVIRONMENT_TYPE)     envContext.devEnvironmentType      = process.env.D365FO_DEV_ENVIRONMENT_TYPE as McpContext['devEnvironmentType'];
    if (process.env.D365FO_BRIDGE_LOG_FILE)          envContext.bridgeLogFile           = process.env.D365FO_BRIDGE_LOG_FILE;

    // Per-request context (AsyncLocalStorage) takes priority over the shared
    // runtimeContext singleton — this prevents workspace paths from bleeding
    // between concurrent HTTP requests from different users.
    const requestCtx = this.requestContextStorage.getStore() ?? {};
    const effectiveRuntime = Object.keys(requestCtx).length > 0
      ? { ...this.runtimeContext, ...requestCtx }
      : this.runtimeContext;

    const hasEnvContext = Object.keys(envContext).length > 0;
    if (!fileContext && !hasEnvContext && Object.keys(effectiveRuntime).length === 0) {
      return null;
    }

    // Priority: runtime > env vars > file config
    return {
      ...fileContext,
      ...envContext,
      ...effectiveRuntime,
    };
  }

  /**
   * The project path the USER configured — D365FO_PROJECT_PATH or projectPath in the
   * config file — and nothing the server set at run time. getContext().projectPath is
   * not that: forceProject() writes the project it activates into runtimeContext, so
   * the merged value can name a project an earlier tool call chose.
   */
  /**
   * The project the SERVER detected (cwd, workspace, well-known folders, the
   * packages scan) — null when there is none, or when it is the one a tool call
   * activated through forceProject(). Detection is not caller-chosen, so its
   * folder may bound project writes; a project the caller activated may not.
   */
  getServerDetectedProject(): D365ProjectInfo | null {
    const detected = this.autoDetectedProject;
    if (!detected?.projectPath) return null;
    if (this.lastForcedProjectPath && sameProjectPath(detected.projectPath, this.lastForcedProjectPath)) return null;
    return detected;
  }

  getConfiguredProjectPath(): string | undefined {
    return this.pinnedPath('projectPath')?.path.trim() || undefined;
  }

  /**
   * Run fn inside an isolated per-request AsyncLocalStorage context.
   * All calls to getContext() within fn (and any awaited Promises it starts)
   * will see ctx merged over runtimeContext, without mutating shared state.
   */
  runWithRequestContext<T>(ctx: Partial<McpContext>, fn: () => Promise<T>): Promise<T> {
    return this.requestContextStorage.run(ctx, fn);
  }

  /**
   * Returns true when the current async call stack runs inside a request-scoped
   * AsyncLocalStorage context. HTTP transport uses this for per-request
   * isolation, so callers should avoid mutating the shared runtimeContext.
   */
  hasRequestContext(): boolean {
    return this.requestContextStorage.getStore() !== undefined;
  }

  /**
   * Returns true when the static configuration (`.mcp.json` + `D365FO_*` env vars)
   * already provides enough workspace context to work without calling `roots/list`.
   *
   * In instanced mode every project has its own dedicated server instance whose
   * config contains both a model name and at least one path. Calling `roots/list`
   * is then unnecessary and causes a -32001 timeout when `mcp-remote` is the
   * transport (it has a hard-coded 60 s request timeout and cannot complete a
   * server-initiated request over HTTP). In instanced mode the workspace is also
   * immutable per instance, so `roots_list_changed` notifications are irrelevant.
   *
   * Awaits `ensureLoaded()` so it is safe to call before the first tool invocation.
   */
  async isStaticallyConfigured(): Promise<boolean> {
    await this.ensureLoaded();
    const ctx = this.getContext();
    const hasModelName = !!ctx?.modelName;
    const hasPath = !!(
      ctx?.workspacePath ||
      ctx?.packagePath   ||
      ctx?.customPackagesPath ||
      ctx?.projectPath   ||
      ctx?.solutionPath
    );
    return hasModelName && hasPath;
  }

  /**
   * Get workspace path from configuration
   * Returns the base PackagesLocalDirectory path if workspacePath contains it
   */
  getPackagePath(): string | null {
    const context = this.getContext();

    // If packagePath is explicitly set, use it
    if (context?.packagePath) {
      const resolved = normalizePath(context.packagePath);
      // Per call, and getPackagePath() runs on most tool paths — as a stderr
      // line it was a [warning] in VS Code on every request, saying nothing new.
      debugLog(`[ConfigManager] Using explicit packagePath: ${resolved}`);
      return resolved;
    }

    // If workspacePath contains PackagesLocalDirectory, extract the base path.
    // Supports both one-level and two-level paths:
    //   K:\AosService\PackagesLocalDirectory\MyPackage\MyModel → K:\AosService\PackagesLocalDirectory
    //   K:\AosService\PackagesLocalDirectory\MyModel           → K:\AosService\PackagesLocalDirectory
    if (context?.workspacePath) {
      const normalized = path.normalize(context.workspacePath);

      const match = normalized.match(/^(.+[\\\/]PackagesLocalDirectory)(?:[\\\/]|$)/i);
      if (match) {
        // Normalize path separators: D365FO paths are always Windows paths (backslashes)
        const extracted = match[1].replace(/\//g, '\\');
        const resolved = normalizePath(extracted);
        debugLog(
          `[ConfigManager] Extracted packagePath from workspacePath: ${resolved}`
        );
        return resolved;
      }
    }

    // Fallback: check if auto-detection already ran and found packagePath
    if (this.autoDetectedProject?.packagePath) {
      return normalizePath(this.autoDetectedProject.packagePath);
    }

    // UDE mode: prefer customPackagesPath from XPP config over well-known path probes.
    // On UDE boxes, C:\AosService\PackagesLocalDirectory may exist but be empty.
    if (this.xppConfig?.customPackagesPath && existsSync(this.xppConfig.customPackagesPath)) {
      if (!(this as any)._packagePathLoggedOnce) {
        console.error(`[ConfigManager] ✅ UDE customPackagesPath: ${this.xppConfig.customPackagesPath}`);
        (this as any)._packagePathLoggedOnce = true;
      }
      return normalizePath(this.xppConfig.customPackagesPath);
    }

    // Last resort (Windows only): scan the machine's drives for AosService.
    // Covers every D365FO installation layout without requiring .mcp.json config —
    // C: (VHD / local developer machine), K: (cloud-hosted VM), J: (newer images)
    // and any other volume the image happened to use.
    const probed = findPackagesRoot();
    if (probed) {
      if (!(this as any)._packagePathLoggedOnce) {
        console.error(`[ConfigManager] ✅ Auto-probed packagePath: ${probed}`);
        (this as any)._packagePathLoggedOnce = true;
      }
      return probed;
    }

    return null;
  }

  /**
   * Get workspace path (specific model path)
   */
  getWorkspacePath(): string | null {
    const context = this.getContext();
    return context?.workspacePath || null;
  }

  /**
   * Get model name from the last segment of workspacePath.
   * Supports both path formats:
   *   K:\AOSService\PackagesLocalDirectory\MyPackage\MyModel → "MyModel"
   *   K:\AOSService\PackagesLocalDirectory\MyModel           → "MyModel"
   * This allows automatic model detection on non-Windows (Azure) without D365FO_MODEL_NAME env var.
   */
  getModelNameFromWorkspacePath(): string | null {
    const workspacePath = this.getContext()?.workspacePath;
    if (!workspacePath) return null;
    // Handle Windows paths on non-Windows: normalize both slash types and strip trailing slashes
    const normalized = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '');
    const segment = normalized.split('/').pop() || null;
    return segment || null;
  }

  /**
   * Get package name from workspacePath when it follows the two-level format:
   *   K:\AOSService\PackagesLocalDirectory\YourPackageName\YourModelName → "YourPackageName"
   * Returns null for one-level paths or when workspacePath is not set.
   */
  getPackageNameFromWorkspacePath(): string | null {
    const workspacePath = this.getContext()?.workspacePath;
    if (!workspacePath) return null;
    const normalized = path.normalize(workspacePath);
    const twoLevel = normalized.match(
      /^.+[\\\/]PackagesLocalDirectory[\\\/]([^\\\/]+)[\\\/][^\\\/]+\\?\/?$/i
    );
    return twoLevel ? twoLevel[1] : null;
  }

  /**
   * Get model name from configuration.
   * Priority:
   *   1) Explicit modelName in mcp.json context
   *   2) Last segment of workspacePath — ONLY when path contains PackagesLocalDirectory
   *      (AOT paths like K:\AosService\PackagesLocalDirectory\MyModel).
   *      Skipped for solution/repo paths like K:\repos\Contoso — those would wrongly
   *      return "Contoso" instead of the real model name from the .rnrproj file.
   *   3) Auto-detected model name from .rnrproj scan
   *   4) D365FO_MODEL_NAME env var
   */
  getModelName(): string | null {
    const context = this.getContext();

    // 1. Explicit config always wins
    if (context?.modelName) return context.modelName;

    // 2. WorkspacePath derivation ONLY for AOT paths inside PackagesLocalDirectory
    const wp = context?.workspacePath;
    if (wp && /PackagesLocalDirectory/i.test(wp)) {
      const fromWp = this.getModelNameFromWorkspacePath();
      // Skip kebab-case names (repo slugs, not D365FO package names)
      if (fromWp && !fromWp.includes('-')) return fromWp;
    }

    // 3. Result from background auto-detection (.rnrproj scan)
    if (this.autoDetectedProject?.modelName) {
      return this.autoDetectedProject.modelName;
    }

    // 4. Env var fallback
    return process.env.D365FO_MODEL_NAME || null;
  }

  /**
   * Get model name together with its detection source for diagnostics.
   * Mirrors the exact priority chain of getModelName() but also returns
   * a human-readable source string for display in get_workspace_info.
   */
  getModelNameWithSource(): { modelName: string | null; source: string } {
    const context = this.getContext();

    if (context?.modelName) {
      // getContext() merges three sources with precedence runtime > env var > file.
      // Report the one that actually produced the value, so the diagnostics don't
      // send the developer looking in .mcp.json for a value that came from the
      // D365FO_MODEL_NAME environment variable.
      const fileContext = this.config?.context || this.config?.servers?.context || null;
      const requestModel = this.requestContextStorage.getStore()?.modelName;
      const runtimeModel = requestModel ?? this.runtimeContext.modelName;
      const envModel = process.env.D365FO_MODEL_NAME?.trim() || undefined;

      let source = '.mcp.json';
      if (runtimeModel) {
        source = 'runtime context (from VS / VS Code)';
      } else if (envModel) {
        source = 'D365FO_MODEL_NAME env var';
      } else if (fileContext?.modelName) {
        source = '.mcp.json';
      }
      return { modelName: context.modelName, source };
    }

    const wp = context?.workspacePath;
    if (wp && /PackagesLocalDirectory/i.test(wp)) {
      const fromWp = this.getModelNameFromWorkspacePath();
      if (fromWp && !fromWp.includes('-')) {
        return { modelName: fromWp, source: 'workspacePath segment' };
      }
    }

    if (this.autoDetectedProject?.modelName) {
      return { modelName: this.autoDetectedProject.modelName, source: 'auto-detected from .rnrproj' };
    }

    return { modelName: null, source: '(not configured)' };
  }

  /**
   * Returns all workspace-info diagnostics in one async call, including
   * the human-readable source for each resolved value.
   * Used by the get_workspace_info tool to produce the Phase-5 diagnostics output.
   */
  async getWorkspaceInfoDiagnostics(): Promise<{
    modelName: string | null;
    modelSource: string;
    isModelSourceAutoDetected: boolean;
    projectPath: string | null;
    projectSource: string;
    /** Projects that build the resolved model when none was selected; else empty. */
    ambiguousProjects: string[];
    packagePath: string | null;
    packageSource: string;
    customPackagesPath: string | null;
    customPackagesSource: string;
    /** The model is configured and the .rnrproj scan is still running in the background. */
    projectDetectionPending: boolean;
  }> {
    // Ensure config is loaded and auto-detection has had a chance to run
    await this.ensureLoaded();
    const ctx = this.config?.servers?.context;
    const detectFrom = this.runtimeContext.workspacePath || ctx?.workspacePath;

    // A model named in D365FO_MODEL_NAME or the config already answers what this
    // call is for (where writes land, which naming applies); the scan below only
    // adds the .rnrproj path. Waiting for it cost every first call 5 s whenever the
    // workspace holds no .rnrproj — the scan ran on, the wait hit its cap. Let it
    // finish in the background and say so.
    if (this.configuredModelName()) {
      this.ensureProjectDetection(detectFrom).catch(() => {});
      return this.workspaceInfoDiagnostics(!this.autoDetectedProject && this.projectScanRunning);
    }

    // If the D365FO_SOLUTIONS_PATH eager scan is still running, wait for it
    // first — that scan populates allDetectedProjects which setRuntimeContextFromRoots
    // needs to do a path-match.  Cap at 5 s so we never block Copilot past its timeout.
    if (this.allDetectedProjectsReady) {
      await Promise.race([
        this.allDetectedProjectsReady,
        new Promise<void>(resolve => setTimeout(resolve, 5_000)),
      ]);
    }

    if (this.autoDetectionAttempted && !this.autoDetectedProject && this.detectionInProgress) {
      // autoDetectionAttempted was set immediately when background scan started,
      // but the scan hasn't finished yet — wait up to 5 s for the result.
      await Promise.race([
        this.detectionInProgress,
        new Promise<void>(resolve => setTimeout(resolve, 5_000)),
      ]);
      this.detectionInProgress = null;
    }
    await this.ensureProjectDetection(detectFrom);
    return this.workspaceInfoDiagnostics(false);
  }

  private async workspaceInfoDiagnostics(projectDetectionPending: boolean): ReturnType<ConfigManager['getWorkspaceInfoDiagnostics']> {
    // Model name
    const { modelName, source: modelSource } = this.getModelNameWithSource();

    // Project path
    let projectPath: string | null = null;
    let projectSource = '(not detected)';

    const pinnedProject = this.pinnedPath('projectPath');
    if (this.runtimeContext.projectPath) {
      projectPath = this.runtimeContext.projectPath;
      projectSource = 'runtime context (from VS Code)';
    } else if (pinnedProject) {
      projectPath = pinnedProject.path;
      projectSource = pinnedProject.source;
    } else if (this.autoDetectedProject?.projectPath) {
      projectPath = this.autoDetectedProject.projectPath;
      projectSource = 'auto-detected from .rnrproj';
    }

    // Package path (MS framework / standard packages — read-only reference root)
    const packagePath = this.getPackagePath();
    let packageSource = '(not configured)';

    const context = this.getContext();
    const fileContext = this.config?.context || this.config?.servers?.context || null;

    if (context?.packagePath) {
      // getContext() merges env vars with higher priority than .mcp.json.
      // Report the actual source so diagnostics don't mislead the developer.
      if (process.env.D365FO_PACKAGE_PATH?.trim()) {
        packageSource = 'D365FO_PACKAGE_PATH env var';
      } else if (fileContext?.packagePath) {
        packageSource = '.mcp.json';
      } else {
        packageSource = 'env var';
      }
    } else if (context?.workspacePath && /PackagesLocalDirectory/i.test(context.workspacePath)) {
      packageSource = 'workspacePath';
    } else if (this.autoDetectedProject?.packagePath) {
      packageSource = 'auto-detected from .rnrproj';
    } else if (packagePath) {
      packageSource = 'drive scan for AosService';
    }

    // Custom write path (D365FO_CUSTOM_PACKAGES_PATH / customPackagesPath in context)
    // — this is the repo working tree where custom model XML is written and tracked by git.
    const customPackagesPath = await this.getCustomPackagesPath();
    let customPackagesSource = '(not configured)';

    if (customPackagesPath) {
      if (process.env.D365FO_CUSTOM_PACKAGES_PATH?.trim()) {
        customPackagesSource = 'D365FO_CUSTOM_PACKAGES_PATH env var';
      } else if (fileContext?.customPackagesPath) {
        customPackagesSource = '.mcp.json';
      } else {
        customPackagesSource = 'XPP config auto-detection';
      }
    }

    // No project, but not "nothing found": the scan resolved the model and stopped
    // short of guessing which of its projects to register writes into. Naming that
    // state (and its alternatives) is what lets the caller act without a second call.
    const ambiguousProjects = projectPath ? [] : this.getAmbiguousProjectPaths();
    if (!projectPath && ambiguousProjects.length > 1) {
      projectSource = `not selected — ${ambiguousProjects.length} projects build this model`;
    }

    const isModelSourceAutoDetected = modelSource.includes('auto-detected');
    return {
      modelName, modelSource, isModelSourceAutoDetected,
      projectPath, projectSource, ambiguousProjects,
      packagePath, packageSource,
      customPackagesPath, customPackagesSource,
      projectDetectionPending,
    };
  }

  /**
   * Returns all projects discovered by the D365FO_SOLUTIONS_PATH scan.
   * Used by get_workspace_info to list available projects for solution switching.
   */
  getAllDetectedProjects(): D365ProjectInfo[] {
    return this.allDetectedProjects;
  }

  /**
   * Every .rnrproj that builds `modelName`, as paths.
   *
   * One model is split across as many projects as its owner wants — fifteen, in
   * the solution that surfaced this — and one object may be referenced by
   * several of them. Anything asking "is this object registered in a project?"
   * has to ask all of them, or a file that compiles perfectly reads as missing
   * from the build. See workspace/projectMembership.ts.
   */
  getProjectsForModel(modelName: string | null | undefined): string[] {
    if (!modelName) return [];
    const needle = modelName.toLowerCase();
    return this.allDetectedProjects
      .filter(p => p.modelName.toLowerCase() === needle && p.projectPath)
      .map(p => p.projectPath!);
  }

  /**
   * The .rnrproj files found in the WORKSPACE when auto-detection refused to pick
   * one of them. Empty whenever a project was resolved — these are the concrete
   * alternatives createD365File names when addToProject has no projectPath to use.
   *
   * Not the same list as getAllDetectedProjects(): that one spans every solution
   * under D365FO_SOLUTIONS_PATH and would answer "which projects exist anywhere",
   * not "which projects is this workspace ambiguous between".
   */
  getWorkspaceProjectCandidates(): D365ProjectInfo[] {
    return this.workspaceProjectCandidates;
  }

  /**
   * The .rnrproj files the SOLUTIONS-PATH scan refused to choose between, because
   * several of them build the model it resolved. Empty whenever a project WAS
   * selected, so a non-empty list always means "the model is known and the project
   * is the caller's to name".
   *
   * Separate from getWorkspaceProjectCandidates(): that list is the workspace's own
   * ambiguity and is empty on this route (the scan only runs because the workspace
   * held no .rnrproj at all). Without this, the alternatives were recorded and then
   * never shown — the caller got a bare "no projectPath could be resolved".
   */
  getAmbiguousProjectPaths(): string[] {
    return this.autoDetectedProject?.ambiguousProjects ?? [];
  }

  /**
   * Explicitly force a specific .rnrproj as the active project.
   * Called when the user passes projectPath to get_workspace_info() to switch solutions.
   * Bypasses the auto-detection cache — takes effect immediately.
   */
  async forceProject(projectPath: string): Promise<D365ProjectInfo | null> {
    try {
      // Captured BEFORE the switch: the model this workspace resolved to on its own.
      // It becomes the write anchor, so a switch cannot silently move where writes land.
      //
      // Detection has to have FINISHED first. It runs in the background and only
      // getWorkspaceInfoDiagnostics() waits for it — which the get_workspace_info
      // handler calls after this method, not before. A switch on the very first tool
      // call therefore used to read a null model here, store no anchor at all, and
      // hand the caller exactly the bypass the anchor exists to deny.
      await this.awaitPendingDetection();
      const modelBeforeSwitch = this.getModelName();
      const detectedBeforeSwitch = this.getServerDetectedProject()?.projectPath;
      if (detectedBeforeSwitch) this.serverDetectedProjectPath = path.normalize(detectedBeforeSwitch);
      const normalizedPath = path.normalize(projectPath);
      const modelName = await extractModelNameFromProject(normalizedPath);
      if (!modelName) {
        console.error(`[ConfigManager] forceProject: could not read model name from ${projectPath}`);
        return null;
      }
      const project: D365ProjectInfo = {
        projectPath: normalizedPath,
        modelName,
        solutionPath: path.dirname(path.dirname(normalizedPath)),
      };
      this.autoDetectedProject = project;
      // Re-selecting the project the server detected — now or before an earlier
      // switch — leaves it detected: marking it forced took away the solution root
      // a zero-config install registers every create through.
      this.lastForcedProjectPath =
        this.serverDetectedProjectPath && sameProjectPath(normalizedPath, this.serverDetectedProjectPath)
          ? null
          : normalizedPath;
      this.autoDetectionAttempted = true;
      // Cache under the project path key so direct lookups work.
      this.autoDetectionCache.set(normalizedPath, project);
      // ALSO cache under the current workspace path key.
      // setRuntimeContext() (called per HTTP request with the VS 2022 workspace path)
      // does a cache lookup by workspace path. Without this, it would overwrite
      // autoDetectedProject with the OLD cached value on the very next request.
      const currentWorkspace = this.runtimeContext.workspacePath;
      if (currentWorkspace) {
        this.autoDetectionCache.set(normalizePath(currentWorkspace), project);
      }
      // Persist projectPath in runtimeContext so getWorkspaceInfoDiagnostics()
      // displays the correct project path even if autoDetectedProject is later
      // overridden by automatic detection (git branch / roots/list).
      // NOTE: we intentionally do NOT pin modelName here — automatic detection
      // (setRuntimeContextFromRoots) should be able to override the model when
      // the user switches git branches or opens a different workspace.
      this.runtimeContext = { ...this.runtimeContext, projectPath: normalizedPath };
      registerCustomModel(modelName);
      // Remember what the workspace resolved to before the FIRST switch: repeated
      // switches must not walk the anchor along with them. Switching back to the
      // anchor clears the state — the workspace is then targeting its own model again.
      const anchor = this.toolForcedProject?.anchorModel ?? modelBeforeSwitch;
      this.toolForcedProject =
        anchor && anchor.trim().toLowerCase() !== modelName.trim().toLowerCase()
          ? { anchorModel: anchor, forcedModel: modelName }
          : null;
      console.error(`[ConfigManager] ✅ forceProject: switched to ${modelName} (${normalizedPath})`);
      return project;
    } catch (err) {
      console.error(`[ConfigManager] forceProject error:`, err);
      return null;
    }
  }

  /**
   * Wait for an in-flight workspace detection, so a caller that needs the
   * workspace's OWN model does not read null while the background scan is still
   * running. Bounded the same way getWorkspaceInfoDiagnostics() bounds it.
   */
  private async awaitPendingDetection(): Promise<void> {
    if (this.autoDetectionAttempted && !this.autoDetectedProject && this.detectionInProgress) {
      await Promise.race([
        this.detectionInProgress,
        new Promise<void>(resolve => setTimeout(resolve, 5_000)),
      ]);
      this.detectionInProgress = null;
    }
    const ctx = this.config?.servers?.context;
    await this.ensureProjectDetection(this.runtimeContext.workspacePath || ctx?.workspacePath);
  }

  /**
   * The model WRITES are anchored to — normally the active model, but after a
   * tool-initiated project switch it stays the model the workspace resolved to
   * on its own.
   *
   * A switch changes which project is ACTIVE — which one gets built, BP-checked
   * and written into. It was never needed for reading: get_object_info, search,
   * find_references and the rest query the symbol index across every model and
   * never consult the active model at all.
   *
   * `get_workspace_info(projectName=…)` is a tool call the agent can make for
   * itself, so letting it move the write target would hand the agent the very
   * self-served consent the cross-model guard exists to deny: refused on
   * "table X lives in another model" → switch project → same write, no refusal.
   * A genuine workspace change (roots/list, git branch) clears the anchor,
   * because then the user really did move.
   */
  getWriteAnchorModel(): string | null {
    return this.toolForcedProject?.anchorModel ?? this.getModelName();
  }

  /**
   * The same anchor, with project detection awaited first — what every write
   * guard must use.
   *
   * getWriteAnchorModel() is synchronous, and in a workspace that configures no
   * `modelName` and sits outside PackagesLocalDirectory its ONLY source is
   * `autoDetectedProject`, a field a background .rnrproj scan fills in. Read
   * before that scan lands it returns null — and a null anchor makes the
   * cross-model guard stand down by design ("never block on a guess"). That
   * leaves a guard which is present, correct, and occasionally simply absent,
   * decided by a race nobody can see. get_workspace_info never had the problem
   * because it awaits the scan; the guards did not.
   *
   * The common path costs nothing: an anchor already known short-circuits before
   * the await.
   */
  async resolveWriteAnchorModel(): Promise<string | null> {
    const known = this.getWriteAnchorModel();
    if (known) return known;
    try {
      await this.awaitPendingDetection();
    } catch {
      /* detection is best-effort — the guard's own null-anchor path still applies */
    }
    return this.getWriteAnchorModel();
  }

  /** The in-effect tool project switch, or null when writes and reads agree. */
  getToolProjectSwitch(): { anchorModel: string; forcedModel: string } | null {
    return this.toolForcedProject;
  }

  /**
   * A pinned project / solution: D365FO_PROJECT_PATH / D365FO_SOLUTION_PATH, else
   * the .mcp.json context — the same env-over-file order getContext() uses.
   *
   * The env var is also what `workspace.projectPath` in the config file becomes
   * (configFile.ts loads settings into process.env), so reading only the .mcp.json
   * context made that documented setting a no-op: the server reported
   * "Project : (not detected)" and registered nothing, with the path configured.
   */
  private pinnedPath(key: 'projectPath' | 'solutionPath'): { path: string; source: string } | null {
    const envName = key === 'projectPath' ? 'D365FO_PROJECT_PATH' : 'D365FO_SOLUTION_PATH';
    const fromEnv = process.env[envName]?.trim();
    if (fromEnv) return { path: fromEnv, source: `${envName} (env var or config file)` };
    const fileContext = this.config?.context || this.config?.servers?.context || null;
    const fromFile = fileContext?.[key];
    return fromFile ? { path: fromFile, source: '.mcp.json' } : null;
  }

  /**
   * Get project path
   * Priority: 1) Runtime context 2) D365FO_PROJECT_PATH / .mcp.json 3) Auto-detection from workspace
   */
  async getProjectPath(): Promise<string | null> {
    // Priority 1: Runtime context
    if (this.runtimeContext.projectPath) {
      return this.runtimeContext.projectPath;
    }

    // Priority 2: Pinned in the environment or the config file
    const pinned = this.pinnedPath('projectPath');
    if (pinned) return pinned.path;

    // Priority 3: Auto-detection
    const context = this.config?.servers?.context;
    await this.ensureProjectDetection(this.runtimeContext.workspacePath || context?.workspacePath);

    return this.autoDetectedProject?.projectPath || null;
  }

  /**
   * Get solution path
   * Priority: 1) Runtime context 2) D365FO_SOLUTION_PATH / .mcp.json 3) Auto-detection from workspace
   */
  async getSolutionPath(): Promise<string | null> {
    // Priority 1: Runtime context
    if (this.runtimeContext.solutionPath) {
      return this.runtimeContext.solutionPath;
    }

    // Priority 2: Pinned in the environment or the config file
    const pinned = this.pinnedPath('solutionPath');
    if (pinned) return pinned.path;
    const context = this.config?.servers?.context;

    // Priority 3: Auto-detection
    await this.ensureProjectDetection(this.runtimeContext.workspacePath || context?.workspacePath);

    return this.autoDetectedProject?.solutionPath || null;
  }

  /**
   * Returns a snapshot of the currently detected project for diagnostic logging.
   * All fields are resolved synchronously from the in-memory state — no async I/O.
   */
  getDetectionSummary(): {
    modelName: string | null;
    source: string;
    projectPath: string | null;
    solutionPath: string | null;
    workspacePath: string | null;
  } {
    const { modelName, source } = this.getModelNameWithSource();
    return {
      modelName,
      source,
      // Same order as getProjectPath()/getSolutionPath(): a pinned path outranks a
      // detected one, or the snapshot names a project writes do not go to.
      projectPath:  this.runtimeContext.projectPath  ??
                    this.pinnedPath('projectPath')?.path  ??
                    this.autoDetectedProject?.projectPath  ?? null,
      solutionPath: this.runtimeContext.solutionPath ??
                    this.pinnedPath('solutionPath')?.path ??
                    this.autoDetectedProject?.solutionPath ?? null,
      workspacePath: this.runtimeContext.workspacePath ??
                     this.config?.servers?.context?.workspacePath ?? null,
    };
  }

  /**
   * Returns ONLY the model name found by scanning .rnrproj files on disk,
   * ignoring whatever is written in .mcp.json / env vars.
   * Useful when the configured modelName is a placeholder and we want to suggest
   * the real model to the user.
   */
  async getRawAutoDetectedModelName(): Promise<string | null> {
    const context = this.config?.servers?.context;
    await this.ensureProjectDetection(this.runtimeContext.workspacePath || context?.workspacePath);
    return this.autoDetectedProject?.modelName || null;
  }

  /**
   * Get auto-detected model name
   * Returns the model name discovered through auto-detection.
   * Skips the scan when modelName is already configured — avoids needless filesystem traversal.
   */
  async getAutoDetectedModelName(): Promise<string | null> {
    // Short-circuit: if .mcp.json / env already provides a model name, skip the disk scan entirely.
    const alreadyKnown = this.getModelName();
    if (alreadyKnown) {
      return alreadyKnown;
    }

    const context = this.config?.servers?.context;
    await this.ensureProjectDetection(this.runtimeContext.workspacePath || context?.workspacePath);

    return this.autoDetectedProject?.modelName || null;
  }

  /**
   * Get the resolved dev environment type.
   * Priority: 1) Explicit env var 2) .mcp.json context 3) Auto-detect
   */
  async getDevEnvironmentType(): Promise<'traditional' | 'ude'> {
    const explicit = process.env.DEV_ENVIRONMENT_TYPE || this.getContext()?.devEnvironmentType;
    if (explicit === 'ude') return 'ude';
    if (explicit === 'traditional') return 'traditional';

    // Auto-detect: check if XPP configs exist
    await this.ensureXppConfig();
    return this.xppConfig ? 'ude' : 'traditional';
  }

  /**
   * Get the custom packages path (UDE: ModelStoreFolder).
   */
  /** The same without loading anything: for a synchronous caller, which then may not know it yet. */
  getLoadedCustomPackagesPath(): string | null {
    return this.getContext()?.customPackagesPath ?? this.xppConfig?.customPackagesPath ?? null;
  }

  /** getMicrosoftPackagesPath without loading anything, see getLoadedCustomPackagesPath. */
  getLoadedMicrosoftPackagesPath(): string | null {
    return this.getContext()?.microsoftPackagesPath ?? this.xppConfig?.microsoftPackagesPath ?? null;
  }

  async getCustomPackagesPath(): Promise<string | null> {
    // Priority 1: .mcp.json context
    const ctx = this.getContext();
    if (ctx?.customPackagesPath) return ctx.customPackagesPath;
    // Priority 2: XPP config auto-detection
    await this.ensureXppConfig();
    return this.xppConfig?.customPackagesPath || null;
  }

  /**
   * Get the Microsoft packages path (UDE: FrameworkDirectory).
   */
  async getMicrosoftPackagesPath(): Promise<string | null> {
    // Priority 1: .mcp.json context
    const ctx = this.getContext();
    if (ctx?.microsoftPackagesPath) return ctx.microsoftPackagesPath;
    // Priority 2: XPP config auto-detection
    await this.ensureXppConfig();
    return this.xppConfig?.microsoftPackagesPath || null;
  }

  /**
   * Get the full active XPP environment config, including ReferencePackagesPaths.
   * Returns null when no XPP config exists (CHE / non-UDE environment).
   */
  async getActiveXppConfig(): Promise<XppEnvironmentConfig | null> {
    await this.ensureXppConfig();
    return this.xppConfig;
  }

  /**
   * Get the cross-reference database server: bridge.xrefDbServer
   * (D365FO_XREF_DB_SERVER) when configured, else the XPP config's
   * CrossReferencesDbServerName (UDE), else null — the bridge then uses localhost.
   *
   * The XPP config exists only on UDE, so on a traditional VM the configured
   * value is the only way to point the bridge at DYNAMICSXREFDB; without it
   * find_references always fell back to its name-based search.
   */
  async getXrefDbServer(): Promise<string | null> {
    const configured = process.env.D365FO_XREF_DB_SERVER?.trim();
    if (configured) return configured;
    await this.ensureXppConfig();
    return this.xppConfig?.xrefDbServer || null;
  }

  /**
   * Get the cross-reference database name: bridge.xrefDbName
   * (D365FO_XREF_DB_NAME) when configured, else the XPP config's
   * CrossReferencesDatabaseName (UDE), else null — cross-references stay off.
   */
  async getXrefDbName(): Promise<string | null> {
    const configured = process.env.D365FO_XREF_DB_NAME?.trim();
    if (configured) return configured;
    await this.ensureXppConfig();
    return this.xppConfig?.xrefDbName || null;
  }

  private ensureXppConfig(): Promise<void> {
    return (this.xppConfigLoad ??= this.loadXppConfig());
  }

  private async loadXppConfig(): Promise<void> {
    this.xppConfigProvider = new XppConfigProvider();
    const configName = process.env.XPP_CONFIG_NAME || undefined;
    try {
      this.xppConfig = await this.xppConfigProvider.getActiveConfig(configName);
    } catch (err) {
      // Every later caller awaits this same promise, so a rejection must not
      // escape it: treat an unreadable config like a missing one.
      console.error(`[ConfigManager] Could not read the XPP config: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    if (this.xppConfig) {
      console.error(`[ConfigManager] XPP config loaded: ${this.xppConfig.configName} v${this.xppConfig.version}`);
      console.error(`   Custom packages: ${this.xppConfig.customPackagesPath}`);
      console.error(`   Microsoft packages: ${this.xppConfig.microsoftPackagesPath}`);
      this.registerCustomRootModels(this.xppConfig.customPackagesPath);
    }
  }

  /**
   * UDE: classify by path, the way the metadata extract does. With no hand-written
   * CUSTOM_MODELS list, every model whose descriptor sits under the custom packages root is
   * custom — including one created by this server in an earlier session, whose name matches
   * neither EXTENSION_PREFIX nor the configured model. A non-empty list stays the user's
   * deliberate choice and is left alone.
   */
  private registerCustomRootModels(customRoot: string | null | undefined): void {
    if (!customRoot || process.env.CUSTOM_MODELS?.split(',').some(m => m.trim())) return;
    try {
      for (const model of scanDescriptors([customRoot]).models) registerCustomModel(model.name);
    } catch { /* classification falls back to the name-based sources */ }
  }
}

// Singleton instance
let configManager: ConfigManager | null = null;

/**
 * Get or create ConfigManager instance
 */
export function getConfigManager(configPath?: string): ConfigManager {
  if (!configManager) {
    configManager = new ConfigManager(configPath);
  }
  return configManager;
}

/**
 * Initialize configuration (load from file)
 */
export async function initializeConfig(
  configPath?: string
): Promise<McpConfig | null> {
  const manager = getConfigManager(configPath);
  return await manager.load();
}

/**
 * Fallback package path when configManager.getPackagePath() returns null.
 * This only happens when no config is loaded AND the drive scan found no
 * AosService\PackagesLocalDirectory on any volume. The value is a safe
 * sentinel — callers get a clear 'file not found' naming a real D365FO
 * location rather than an empty path, and never a silently wrong drive.
 */
export function fallbackPackagePath(): string {
  return FALLBACK_PACKAGES_ROOT;
}

/**
 * Extract the package name from a D365FO file path.
 * Standard AOT layout: .../PackagesLocalDirectory/{Package}/{Model}/Ax{Type}/{Name}.xml
 * Returns the package name (first segment after PackagesLocalDirectory), or null.
 * The package name is what isStandardModel() checks against (e.g. ApplicationSuite).
 */
export function extractModelFromFilePath(filePath: string): string | null {
  const normalised = filePath.replace(/\\/g, '/');
  const match = normalised.match(/PackagesLocalDirectory\/([^/]+)\/[^/]+\/Ax[^/]+\//i);
  if (match) {
    return match[1]; // package name (first segment, e.g. ApplicationSuite)
  }
  return null;
}
