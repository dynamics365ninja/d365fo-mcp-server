/**
 * BridgeClient — Manages the C# D365MetadataBridge child process.
 *
 * Protocol: newline-delimited JSON-RPC over stdin/stdout.
 * Stderr: diagnostics/logging (forwarded to console.error).
 *
 * Lifecycle:
 *   1. `initialize()` — spawns the .exe, waits for "ready" JSON
 *   2. `call(method, params)` — sends a request, returns promise of response
 *   3. `dispose()` — kills the child process
 *
 * The client is designed to be a singleton field on XppServerContext.
 * It is only initialized when running on a Windows VM with D365FO installed.
 */

import { ChildProcess, spawn } from 'child_process';
import { EventEmitter } from 'events';
import * as path from 'path';
import * as fs from 'fs';
import { fileURLToPath } from 'url';
import type {
  BridgeResponse,
  BridgeReadyPayload,
  BridgeInfoPayload,
  BridgeTableInfo,
  BridgeClassInfo,
  BridgeEnumInfo,
  BridgeEdtInfo,
  BridgeFormInfo,
  BridgeQueryInfo,
  BridgeViewInfo,
  BridgeDataEntityInfo,
  BridgeReportInfo,
  BridgeReferenceResult,
  BridgeSearchResult,
  BridgeMethodSource,
  BridgeListResult,
  BridgeValidateResult,
  BridgeResolveResult,
  BridgeRefreshResult,
  BridgeRoundTripResult,
  BridgeWriteResult,
  BridgeSmartTableResult,
  BridgeBatchOperationRequest,
  BridgeBatchOperationResult,
  BridgeCapabilities,
  BridgeFormPatternDiscoveryResult,
  BridgeSecurityPrivilegeResult,
  BridgeSecurityDutyResult,
  BridgeSecurityRoleResult,
  BridgeMenuItemResult,
  BridgeTableExtensionListResult,
  BridgeCompletionResult,
  BridgeExtensionClassResult,
  BridgeEventSubscriberResult,
  BridgeApiUsageCallersResult,
} from './bridgeTypes.js';
import { packagesRoots } from '../utils/packagesRoot.js';
import type { AxDbConfig } from '../config/axdbSql.js';
import type { AxDbMethod } from './bridgeTypes.js';
import { BridgeLineReader } from './lineReader.js';

// Re-export types for convenience
export type { BridgeReadyPayload, BridgeInfoPayload } from './bridgeTypes.js';
export * from './bridgeTypes.js';

const BRIDGE_EXE_NAME = 'D365MetadataBridge.exe';

/** Where a built bridge is looked for inside this installation, in order. */
export function bridgeExeCandidates(): string[] {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return [
    // Development: built in-tree
    path.resolve(here, '../../bridge/D365MetadataBridge/bin/Release', BRIDGE_EXE_NAME),
    // Production: alongside the server
    path.resolve(here, './', BRIDGE_EXE_NAME),
    path.resolve(here, BRIDGE_EXE_NAME),
  ];
}

/**
 * The bridge binary the server would start, found without starting it: the
 * configured path when one is set (and exists — a configured path is never
 * second-guessed), otherwise the first built candidate. For callers that only
 * need the binary, such as the trace analysis (`--analyze-trace`), which touches
 * no D365FO assembly and so works even when the long-running bridge did not start.
 */
export function locateBridgeExe(configured = process.env.D365FO_BRIDGE_EXE_PATH?.trim()): string | undefined {
  if (configured) return fs.existsSync(configured) ? configured : undefined;
  return bridgeExeCandidates().find(c => fs.existsSync(c));
}

/** Parse a positive-integer env var with a fallback (ignores invalid/non-positive values). */
function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Like envInt but accepts 0 (used by knobs where 0 means "disabled"). */
function envIntZero(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

// Configurable via env so large installations / slow VMs can raise the limits.
// Exported so the readiness gate (bridgeReadiness.ts) bounds its wait by the
// same budget the child process is actually given to come up.
export const READY_TIMEOUT_MS = envInt('BRIDGE_READY_TIMEOUT_MS', 30_000); // 30s for metadata provider init
const CALL_TIMEOUT_MS = envInt('BRIDGE_CALL_TIMEOUT_MS', 60_000);   // 60s per call (large searches can take time)
const MAX_RETRIES = envIntZero('BRIDGE_MAX_RETRIES', 2);            // retries for READ calls only (0 = disabled)
const HEALTHCHECK_MS = envIntZero('BRIDGE_HEALTHCHECK_MS', 0);      // idle ping interval (0 = disabled)
const MAX_RESTARTS = envInt('BRIDGE_MAX_RESTARTS', 3);              // max child respawns per minute
const PLATFORM_CHECK_MS = envIntZero('BRIDGE_PLATFORM_CHECK_MS', 60_000); // platform-change check (0 = disabled)
const RESTART_WINDOW_MS = 60_000;
/** A platform that failed to start is tried again after this many check intervals. */
const FAILED_PLATFORM_BACKOFF = 10;
const PING_TIMEOUT_MS = 5_000;
const RETRY_BASE_DELAY_MS = 250;
const KILL_GRACE_MS = envInt('BRIDGE_KILL_GRACE_MS', 2_000);        // stdin-end → SIGTERM
const KILL_HARD_MS = envInt('BRIDGE_KILL_HARD_MS', 3_000);          // SIGTERM → SIGKILL, and SIGKILL → give up

/**
 * Methods safe to auto-retry on timeout/pipe error: idempotent READS only.
 * Writes (create/modify/delete/batch/refresh) must NEVER be retried — the
 * operation may have already applied on the bridge side before the timeout fired.
 */
const RETRYABLE_METHODS = new Set([
  'ping', 'getInfo', 'getCapabilities',
  'readTable', 'readClass', 'readEnum', 'readEdt', 'readForm', 'readQuery',
  'readView', 'readDataEntity', 'readReport', 'readSecurityPrivilege',
  'readSecurityDuty', 'readSecurityRole', 'readMenuItem', 'readTableExtensions',
  'getMethodSource', 'searchObjects', 'listObjects', 'findReferences',
  'getCompletionMembers', 'findExtensionClasses', 'findEventSubscribers',
  'findApiUsageCallers', 'listXrefModules', 'resolveObjectInfo', 'validateObject', 'discoverFormPatterns',
  'roundTripXml',
]);

/**
 * Errors that indicate a transient transport problem (vs. a deterministic bridge error).
 *
 * Exported for the lifecycle test, which derives the message the child-exit handler
 * actually produces and checks it lands here: the two used to disagree. This matched
 * only the phrase "exited unexpectedly", which no code path ever emitted — the exit
 * handler said "Bridge process exited before becoming ready", so a child that crashed
 * with a READ in flight (the AOS metadata provider dying mid-query is the common case)
 * was classified as a deterministic failure and thrown at the caller instead of being
 * retried against a respawned child.
 */
export function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('timed out') ||
    msg.includes('Bridge is not ready') ||
    msg.includes('Bridge process exited') ||
    msg.includes('Bridge process error') ||
    msg.includes('Failed to write to bridge stdin') ||
    msg.includes('Bridge restarting')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * True when `promise` settled within `ms`. The timer is cleared on the fast path so
 * a pending kill-escalation deadline cannot hold the event loop open after the child
 * has already exited.
 */
async function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true), expired]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The paths the child is started with. They decide which platform DLLs and metadata it loads. */
export interface BridgeLaunchPaths {
  packagesPath: string;
  referencePackagesPath?: string;
  binPath?: string;
}

/** The real path of `p` (junctions and symlinks followed), or `p` itself when it cannot be resolved. */
function realPathOrSelf(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/**
 * One string per platform the child would load from these paths. The bin folder is resolved
 * through junctions, so a `Current` link moved to a newer platform folder changes it even
 * though the configured path string stays the same.
 */
export function launchFingerprint(paths: BridgeLaunchPaths): string {
  const bin = paths.binPath ?? path.join(paths.packagesPath, 'bin');
  return [bin, paths.packagesPath, paths.referencePackagesPath ?? '']
    .map(p => (p ? realPathOrSelf(p) : ''))
    .join('|')
    .toLowerCase();
}

/** Just the launch paths of `from`, all three set, so assigning them replaces every one. */
function launchPaths(from: BridgeLaunchPaths): BridgeLaunchPaths {
  return {
    packagesPath: from.packagesPath,
    referencePackagesPath: from.referencePackagesPath,
    binPath: from.binPath,
  };
}

/** The same paths with junctions and symlinks followed. */
function realLaunchPaths(from: BridgeLaunchPaths): BridgeLaunchPaths {
  return {
    packagesPath: realPathOrSelf(from.packagesPath),
    referencePackagesPath: from.referencePackagesPath && realPathOrSelf(from.referencePackagesPath),
    binPath: from.binPath && realPathOrSelf(from.binPath),
  };
}

export interface BridgeClientOptions {
  axdb?: AxDbConfig;
  /** Path to the D365MetadataBridge.exe (auto-detected if omitted) */
  bridgeExePath?: string;
  /** e.g. K:\AosService\PackagesLocalDirectory — the volume varies by VM image */
  packagesPath: string;
  /**
   * Optional secondary packages path.
   * UDE: Microsoft FrameworkDirectory (e.g. %LOCALAPPDATA%\Microsoft\Dynamics365\{ver}\PackagesLocalDirectory).
   * When provided the bridge initialises a second DiskProvider and transparently falls back to it
   * for any object not found in the primary path — so both custom and Microsoft-shipped metadata
   * resolve correctly without having to choose one path over the other.
   */
  referencePackagesPath?: string;
  /**
   * Read-only roots of other repositories (environment.additionalMetadataPaths), searched after
   * packagesPath and before referencePackagesPath. Not a launch path: no platform change moves
   * them, so they stay as given across a restart.
   */
  additionalPackagesPaths?: string[];
  /**
   * Explicit path to the D365FO bin directory containing Microsoft.Dynamics.*.dll.
   * Traditional: omit — defaults to {packagesPath}/bin.
   * UDE: set to microsoftPackagesPath/bin (the FrameworkDirectory bin folder).
   */
  binPath?: string;
  /** SQL Server instance for cross-references (default: localhost) */
  xrefServer?: string;
  /** XRef database name (default: DYNAMICSXREFDB) */
  xrefDatabase?: string;
  /** Timeout for the ready signal in ms */
  readyTimeoutMs?: number;
  /** Timeout for each RPC call in ms */
  callTimeoutMs?: number;
  /** Path to a log file for bridge diagnostics (append mode) */
  logFile?: string;
  /** Max automatic retries for READ calls on timeout/pipe error (default: BRIDGE_MAX_RETRIES env or 2) */
  maxRetries?: number;
  /** Idle ping interval in ms, 0 = disabled (default: BRIDGE_HEALTHCHECK_MS env or 0) */
  healthcheckMs?: number;
  /** Max child respawns per 60s before giving up (default: BRIDGE_MAX_RESTARTS env or 3) */
  maxRestarts?: number;
  /**
   * How often, at most, a call checks whether the platform under the child changed
   * (default: BRIDGE_PLATFORM_CHECK_MS env or 60000, 0 = disabled).
   */
  platformCheckMs?: number;
  /**
   * Re-reads the launch paths from their source (UDE: the newest XPP config), so a platform
   * update that writes a new config is followed. Without it, only junction moves under the
   * paths the client was started with are detected. Returning null keeps the current paths.
   */
  resolveLaunchPaths?: () => Promise<BridgeLaunchPaths | null> | BridgeLaunchPaths | null;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  /**
   * The method this call is waiting on. Read by the health check: a ping that
   * times out while a WRITE is outstanding means the child is busy — writes hold
   * every read slot by design — not that it is wedged.
   */
  method: string;
}

export class BridgeClient extends EventEmitter {
  private process: ChildProcess | null = null;
  private lineReader = new BridgeLineReader();
  private requestId = 0;
  private pending = new Map<string, PendingRequest>();
  private readyPayload: BridgeReadyPayload | null = null;
  private _isReady = false;
  private _disposed = false;
  private restartPromise: Promise<void> | null = null;
  private restartTimestamps: number[] = [];
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  /** Fingerprint of the paths the running child was started with (see launchFingerprint). */
  private startedFingerprint: string | undefined;
  private lastPlatformCheck = 0;
  private platformCheck: Promise<void> | null = null;
  /** The folders the running child loaded, junctions resolved: the way back from a failed switch. */
  private startedRealPaths: BridgeLaunchPaths | undefined;
  /** The paths as configured. They stay watched even while the child runs on resolved ones. */
  private watchedPaths: BridgeLaunchPaths;

  public readonly options: BridgeClientOptions;

  private startedExePath: string | undefined;

  constructor(options: BridgeClientOptions) {
    super();
    this.options = options;
    this.watchedPaths = launchPaths(options);
  }

  /** Whether the bridge process is running and the metadata provider initialized */
  get isReady(): boolean { return this._isReady && !this._disposed; }
  get axdbSqlAvailable(): boolean { return this.readyPayload?.axdbSqlAvailable ?? false; }
  /** False for a bridge built before sql.blockedData existed: it ignores the list it is given. */
  get axdbBlocksData(): boolean { return this.readyPayload?.axdbBlocksData ?? false; }
  /** The binary this client started, for one-shot modes such as --analyze-trace; undefined before the first start. */
  get exePath(): string | undefined { return this.startedExePath; }

  /** Whether the MS metadata API is available (set after ready) */
  get metadataAvailable(): boolean { return this.readyPayload?.metadataAvailable ?? false; }

  /** Whether the cross-reference DB is available (set after ready) */
  get xrefAvailable(): boolean { return this.readyPayload?.xrefAvailable ?? false; }

  /** The ready payload from the bridge process */
  get ready(): BridgeReadyPayload | null { return this.readyPayload; }

  // Lifecycle

  /**
   * Spawn the C# bridge process and wait for the "ready" message.
   * Resolves with the BridgeReadyPayload on success.
   * Rejects if the process fails to start or doesn't send ready in time.
   */
  async initialize(): Promise<BridgeReadyPayload> {
    if (this._disposed) throw new Error('BridgeClient has been disposed');
    if (this._isReady) return this.readyPayload!;

    const payload = await this.spawnAndWaitReady();
    this.startHealthcheck();
    return payload;
  }

  /** Spawn the child process and wait for its "ready" message. Used by initialize() and restart(). */
  private async spawnAndWaitReady(): Promise<BridgeReadyPayload> {
    const exePath = this.resolveBridgeExe();
    this.startedExePath = exePath;
    this.startedFingerprint = launchFingerprint(this.options);
    this.startedRealPaths = realLaunchPaths(this.options);
    this.lastPlatformCheck = Date.now();
    const args = [
      '--packages-path', this.options.packagesPath,
    ];
    if (this.options.referencePackagesPath) {
      args.push('--reference-packages-path', this.options.referencePackagesPath);
    }
    for (const root of this.options.additionalPackagesPaths ?? []) {
      args.push('--additional-packages-path', root);
    }
    if (this.options.binPath) {
      args.push('--bin-path', this.options.binPath);
    }
    if (this.options.xrefServer) {
      args.push('--xref-server', this.options.xrefServer);
    }
    if (this.options.xrefDatabase) {
      args.push('--xref-database', this.options.xrefDatabase);
    }
    if (this.options.logFile) {
      args.push('--log-file', this.options.logFile);
    }

    const sql = this.options.axdb;
    if (sql) {
      args.push('--axdb-server', sql.server, '--axdb-database', sql.database,
        '--axdb-timeout', String(sql.commandTimeoutSeconds), '--axdb-max-rows', String(sql.maxRows));
      if (sql.trustServerCertificate) args.push('--axdb-trust-certificate');
      if (sql.blockedData.length > 0) args.push('--axdb-blocked-data', sql.blockedData.join(','));
    }

    console.error(`[BridgeClient] Spawning: ${exePath} ${args.join(' ')}`);

    return new Promise<BridgeReadyPayload>((resolve, reject) => {
      const timeout = setTimeout(() => {
        // Kill only the child; the client stays usable for a later restart()/dispose().
        // Not awaited — this rejects the ready promise now and lets the escalation
        // run behind it; a later dispose() has nothing left to wait for either way.
        void this.killChild();
        reject(new Error(`Bridge process did not become ready within ${this.options.readyTimeoutMs ?? READY_TIMEOUT_MS}ms`));
      }, this.options.readyTimeoutMs ?? READY_TIMEOUT_MS);

      try {
        this.process = spawn(exePath, args, {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch (err) {
        clearTimeout(timeout);
        reject(new Error(`Failed to spawn bridge: ${err}`));
        return;
      }

      // Capture the child so late events from a replaced (restarted) process cannot
      // corrupt the state of its successor.
      const child = this.process;

      // Streams can emit EPIPE/ECONNRESET if the child dies mid-write. Without a
      // listener that throws as an uncaughtException and kills the whole server, so
      // just log it; recovery is handled by the child's 'error'/'exit' handlers below.
      const onStreamError = (where: string) => (err: Error) => {
        console.error(`[BridgeClient] ${where} stream error: ${err.message}`);
      };
      child.stdin?.on('error', onStreamError('stdin'));
      child.stdout?.on('error', onStreamError('stdout'));
      child.stderr?.on('error', onStreamError('stderr'));

      // Handle stdout — newline-delimited JSON
      child.stdout!.on('data', (chunk: Buffer) => {
        if (this.process !== child) return;
        // The reader searches only the new chunk for the newline and decodes
        // across chunk boundaries (see lineReader.ts). Lines it has not handed
        // out yet stay in it, as they stayed in the old string buffer, so the
        // early return on "ready" below still leaves the rest for the next chunk.
        this.lineReader.push(chunk);
        let rawLine: string | undefined;
        while ((rawLine = this.lineReader.next()) !== undefined) {
          const line = rawLine.trim();
          if (!line) continue;

          try {
            const msg: BridgeResponse = JSON.parse(line);

            // Handle the initial "ready" message
            if (msg.id === 'ready' && msg.result) {
              clearTimeout(timeout);
              this.readyPayload = msg.result as BridgeReadyPayload;
              this._isReady = true;
              console.error(`[BridgeClient] Ready: metadata=${this.readyPayload.metadataAvailable}, xref=${this.readyPayload.xrefAvailable}`);
              this.emit('ready', this.readyPayload);
              resolve(this.readyPayload);
              return;
            }

            // Handle RPC responses
            const pending = this.pending.get(msg.id);
            if (pending) {
              this.pending.delete(msg.id);
              clearTimeout(pending.timer);
              if (msg.error) {
                // -32001 "not found" from a read is a normal negative result (T | null),
                // not a failure; the write path's -32001 keeps a distinct message and rejects.
                if (msg.error.code === -32001 && /not found/i.test(msg.error.message ?? '')) {
                  pending.resolve(null);
                } else {
                  pending.reject(new Error(`Bridge error [${msg.error.code}]: ${msg.error.message}`));
                }
              } else {
                pending.resolve(msg.result);
              }
            }
          } catch {
            console.error(`[BridgeClient] Failed to parse line: ${line.substring(0, 200)}`);
          }
        }
      });

      // Forward stderr for diagnostics
      child.stderr!.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8').trim();
        if (text) {
          for (const line of text.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            // With a log file configured, forward all stderr lines; otherwise only errors/warnings.
            if (this.options.logFile ||
                trimmed.includes('[ERROR]') || trimmed.includes('[WARN]')) {
              console.error(`[Bridge] ${trimmed}`);
            }
          }
        }
      });

      child.on('error', (err) => {
        if (this.process !== child) return;
        clearTimeout(timeout);
        this._isReady = false;
        console.error(`[BridgeClient] Process error: ${err.message}`);
        this.rejectAllPending(new Error(`Bridge process error: ${err.message}`));
        reject(err);
      });

      child.on('exit', (code, signal) => {
        if (this.process !== child) return;
        clearTimeout(timeout);
        this._isReady = false;
        console.error(`[BridgeClient] Process exited: code=${code}, signal=${signal}`);
        // Two different audiences, two different truths. The spawn promise only
        // matters before ready, so "before becoming ready" is right there. In-flight
        // calls are the opposite case — the child was up and serving them — and they
        // must get a message isTransientError() recognises, or a read that was in the
        // pipe when the child crashed is reported as a hard failure instead of being
        // retried against a respawned child.
        this.rejectAllPending(new Error(`Bridge process exited unexpectedly: code=${code}, signal=${signal}`));
        reject(new Error(`Bridge process exited before becoming ready: code=${code}, signal=${signal}`));
      });
    });
  }

  /**
   * Send a JSON-RPC call to the bridge and return the result.
   * Rejects if bridge is not ready, the call times out, or the bridge returns an error.
   *
   * READ methods (RETRYABLE_METHODS) are transparently retried on transient
   * transport failures — timeout, dead pipe, child exit — with jittered
   * exponential backoff and a health-checked restart of the child in between.
   * Write methods are never retried: a timed-out write may have already
   * applied on the bridge side, and replaying it could duplicate the operation.
   */
  async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const maxRetries = RETRYABLE_METHODS.has(method) ? (this.options.maxRetries ?? MAX_RETRIES) : 0;

    for (let attempt = 0; ; attempt++) {
      try {
        await this.followPlatformChange();
        if (this.restartPromise) await this.restartPromise;
        return await this.callOnce<T>(method, params);
      } catch (err) {
        if (attempt >= maxRetries || this._disposed || !isTransientError(err)) {
          throw err;
        }
        const delay = RETRY_BASE_DELAY_MS * 2 ** attempt + Math.floor(Math.random() * 100);
        console.error(
          `[BridgeClient] Read call '${method}' failed (${err instanceof Error ? err.message : err}) — ` +
          `retry ${attempt + 1}/${maxRetries} in ${delay}ms`
        );
        await sleep(delay);
        await this.ensureHealthy();
      }
    }
  }

  /** Live SQL is never replayed, including reads. Server SQL budget is at most 45s. */
  async callAxDb(method: AxDbMethod, params: Record<string, unknown>): Promise<unknown> {
    await this.followPlatformChange();
    if (this.restartPromise) await this.restartPromise;
    return this.callOnce(method, params, 50_000);
  }

  /** Single-shot RPC send with no retry. */
  private callOnce<T>(method: string, params: Record<string, unknown>, timeoutOverrideMs?: number): Promise<T> {
    if (!this._isReady || this._disposed || !this.process?.stdin?.writable) {
      return Promise.reject(new Error('Bridge is not ready'));
    }

    const id = String(++this.requestId);
    const request = JSON.stringify({ id, method, params }) + '\n';

    return new Promise<T>((resolve, reject) => {
      const timeoutMs = timeoutOverrideMs ?? this.options.callTimeoutMs ?? CALL_TIMEOUT_MS;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Bridge call '${method}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
        method,
      });

      this.process!.stdin!.write(request, 'utf8', (err) => {
        if (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(new Error(`Failed to write to bridge stdin: ${err.message}`));
        }
      });
    });
  }

  /**
   * Verify the child is alive and responding; respawn it if not.
   * Called between read-retry attempts and from the idle health-check.
   */
  private async ensureHealthy(): Promise<void> {
    if (this._disposed) throw new Error('BridgeClient disposed');

    if (this.processAlive()) {
      try {
        await this.callOnce<string>('ping', {}, PING_TIMEOUT_MS);
        return;
      } catch {
        // A ping that misses while a WRITE is outstanding is evidence the child
        // is BUSY, not wedged: a write takes every read slot on purpose, so
        // nothing — ping included — is answered until it finishes. Restarting
        // here would rejectAllPending and kill the child halfway through an AOT
        // write, which is not transactional. Leave it alone; the write's own
        // timeout is what decides it has gone too long.
        if (this.hasPendingWrite()) {
          console.error(
            '[BridgeClient] health-check ping timed out while a write is in flight — ' +
            'treating the child as busy, not wedged, and NOT restarting it.',
          );
          return;
        }
        // alive but wedged — fall through to restart
      }
    }
    await this.restart();
  }

  /** Is a non-retryable (write/refresh) call outstanding? See ensureHealthy. */
  private hasPendingWrite(): boolean {
    for (const p of this.pending.values()) {
      if (p.method !== 'ping' && !RETRYABLE_METHODS.has(p.method)) return true;
    }
    return false;
  }

  private processAlive(): boolean {
    return this._isReady && this.process !== null && this.process.exitCode === null;
  }

  /**
   * Tear down the current child and spawn a fresh one. Concurrent callers
   * share a single in-flight restart. Capped at maxRestarts per 60s to avoid
   * crash loops — past the cap the error tells the user where to look.
   */
  async restart(): Promise<BridgeReadyPayload> {
    if (this._disposed) throw new Error('BridgeClient disposed');

    if (this.restartPromise) {
      await this.restartPromise;
      return this.readyPayload!;
    }

    const now = Date.now();
    const maxRestarts = this.options.maxRestarts ?? MAX_RESTARTS;
    this.restartTimestamps = this.restartTimestamps.filter(t => now - t < RESTART_WINDOW_MS);
    if (this.restartTimestamps.length >= maxRestarts) {
      throw new Error(
        `Bridge child restarted ${maxRestarts}x within ${RESTART_WINDOW_MS / 1000}s and keeps failing — giving up. ` +
        `Check the bridge log (D365FO_BRIDGE_LOG_FILE) for the underlying crash.`
      );
    }
    this.restartTimestamps.push(now);

    this.restartPromise = (async () => {
      console.error('[BridgeClient] Restarting bridge child process…');
      this.rejectAllPending(new Error('Bridge restarting'));
      // Awaited: respawning while the old child still holds the packages directory
      // is what a restart exists to get away from.
      await this.killChild();
      this._isReady = false;
      this.readyPayload = null;
      this.lineReader.reset();
      await this.spawnAndWaitReady();
      console.error('[BridgeClient] Bridge child restarted successfully');
    })();

    try {
      await this.restartPromise;
    } finally {
      this.restartPromise = null;
    }
    return this.readyPayload!;
  }

  /**
   * Restart the child on the new platform when the platform under it changed.
   *
   * The child loads the platform DLLs once, at start, and keeps them loaded and locked. After a
   * platform update (a new XPP config on UDE, or a `Current` junction moved to a newer folder) it
   * kept answering from the old platform until the server restarted, and the old folder could
   * not be removed. At most once per platformCheckMs, and only while no call is in flight (a
   * restart rejects in-flight calls), this re-reads the launch paths and restarts on a change.
   * A failed check or switch is logged and never fails the call that triggered it.
   */
  private followPlatformChange(): Promise<void> {
    if (this.platformCheck) return this.platformCheck;
    const intervalMs = this.options.platformCheckMs ?? PLATFORM_CHECK_MS;
    if (!intervalMs || !this._isReady || this._disposed || this.restartPromise || !this.startedFingerprint) {
      return Promise.resolve();
    }
    if (Date.now() - this.lastPlatformCheck < intervalMs) return Promise.resolve();
    if (this.pending.size > 0) return Promise.resolve(); // checked again by the next call

    this.platformCheck = (async () => {
      this.lastPlatformCheck = Date.now();
      try {
        const next = (await this.options.resolveLaunchPaths?.()) ?? this.watchedPaths;
        if (launchFingerprint(next) === this.startedFingerprint) return;
        // A link that points nowhere, or a folder still being filled: keep the running child.
        if (!fs.existsSync(next.binPath ?? path.join(next.packagesPath, 'bin'))) return;
        if (this.pending.size > 0 || this._disposed) {
          this.lastPlatformCheck = 0; // a call started meanwhile: try again on the next one
          return;
        }
        const bin = realPathOrSelf(next.binPath ?? path.join(next.packagesPath, 'bin'));
        console.error(`[BridgeClient] The platform changed (bin ${bin}). Restarting the bridge on it.`);
        await this.switchPlatform(next);
      } catch (err) {
        console.error(`[BridgeClient] Platform check failed: ${err instanceof Error ? err.message : err}`);
      }
    })().finally(() => {
      this.platformCheck = null;
    });
    return this.platformCheck;
  }

  /**
   * Restart the child on `next`. A restart ends the old child first, so when the new platform
   * does not start, or starts without the metadata the old one had, go back to the folders
   * that worked: otherwise nothing would call the bridge again and it would stay unavailable
   * until the server restarts.
   */
  private async switchPlatform(next: BridgeLaunchPaths): Promise<void> {
    const previous = this.startedRealPaths ?? launchPaths(this.options);
    const watched = this.watchedPaths;
    const hadMetadata = this.metadataAvailable;
    Object.assign(this.options, launchPaths(next));
    try {
      await this.restart();
      if (hadMetadata && !this.metadataAvailable) throw new Error('it started without metadata');
      this.watchedPaths = launchPaths(next);
    } catch (err) {
      console.error(
        `[BridgeClient] The new platform did not start (${err instanceof Error ? err.message : err}). ` +
        'Going back to the previous one; it is tried again later.',
      );
      Object.assign(this.options, previous);
      this.watchedPaths = watched;
      try {
        await this.restart();
      } finally {
        const intervalMs = this.options.platformCheckMs ?? PLATFORM_CHECK_MS;
        this.lastPlatformCheck = Date.now() + (FAILED_PLATFORM_BACKOFF - 1) * intervalMs;
      }
    }
  }

  /** Periodic idle ping (BRIDGE_HEALTHCHECK_MS > 0) — proactively respawns a dead/wedged child. */
  private startHealthcheck(): void {
    const intervalMs = this.options.healthcheckMs ?? HEALTHCHECK_MS;
    if (!intervalMs || this.healthTimer) return;

    this.healthTimer = setInterval(() => {
      if (this._disposed || this.restartPromise) return;
      // Skip when calls are in flight — they detect failures themselves.
      if (this.pending.size > 0) return;
      void this.ensureHealthy().catch((err) => {
        console.error(`[BridgeClient] Health-check failed: ${err instanceof Error ? err.message : err}`);
      });
    }, intervalMs);
    if (typeof this.healthTimer.unref === 'function') this.healthTimer.unref();
  }

  /**
   * Gracefully shut down the bridge process.
   *
   * Awaitable, and the shutdown coordinator does await it: the escalation below is
   * driven by timers, and unref'd timers scheduled by a synchronous dispose() never
   * get to fire — the process exits first. A child that had gone unresponsive was
   * therefore left running with the packages directory open, so the next server start
   * met a second bridge holding the same metadata, and the user met an orphan they
   * had to find in Task Manager.
   */
  async dispose(): Promise<void> {
    if (this._disposed) return;
    this._disposed = true;
    this._isReady = false;

    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.rejectAllPending(new Error('BridgeClient disposed'));
    await this.killChild();
  }

  /**
   * Kill the current child process (used by dispose and restart), escalating until
   * it is actually gone: end stdin so it can finish an in-flight AOT write, then
   * SIGTERM, then SIGKILL. Resolves when the child exits, or after the last step's
   * budget — shutdown must not be the thing that hangs.
   */
  private async killChild(): Promise<void> {
    // Capture the reference before clearing this.process so the exit listener below
    // (and any late event from the replaced child) cannot touch its successor.
    const child = this.process;
    this.process = null;
    if (!child) return;
    if (child.exitCode !== null || child.signalCode !== null) return;

    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
    });

    try { child.stdin?.end(); } catch { /* pipe already gone */ }
    if (await settledWithin(exited, KILL_GRACE_MS)) return;

    console.error('[BridgeClient] Child did not exit on stdin close — sending SIGTERM');
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
    if (await settledWithin(exited, KILL_HARD_MS)) return;

    console.error('[BridgeClient] Child survived SIGTERM — sending SIGKILL');
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
    if (!(await settledWithin(exited, KILL_HARD_MS))) {
      console.error(`[BridgeClient] Child pid=${child.pid} did not die after SIGKILL — abandoning it`);
    }
  }

  // ========================================
  // Typed convenience methods
  // ========================================

  async ping(): Promise<string> {
    return this.call<string>('ping');
  }

  async readTable(tableName: string): Promise<BridgeTableInfo | null> {
    return this.call<BridgeTableInfo | null>('readTable', { tableName });
  }

  async readClass(className: string): Promise<BridgeClassInfo | null> {
    return this.call<BridgeClassInfo | null>('readClass', { className });
  }

  async readEnum(enumName: string): Promise<BridgeEnumInfo | null> {
    return this.call<BridgeEnumInfo | null>('readEnum', { enumName });
  }

  async readEdt(edtName: string): Promise<BridgeEdtInfo | null> {
    return this.call<BridgeEdtInfo | null>('readEdt', { edtName });
  }

  async readForm(formName: string): Promise<BridgeFormInfo | null> {
    return this.call<BridgeFormInfo | null>('readForm', { formName });
  }

  async readQuery(queryName: string): Promise<BridgeQueryInfo | null> {
    return this.call<BridgeQueryInfo | null>('readQuery', { queryName });
  }

  async readView(viewName: string): Promise<BridgeViewInfo | null> {
    return this.call<BridgeViewInfo | null>('readView', { viewName });
  }

  async readDataEntity(entityName: string): Promise<BridgeDataEntityInfo | null> {
    return this.call<BridgeDataEntityInfo | null>('readDataEntity', { entityName });
  }

  async readReport(reportName: string): Promise<BridgeReportInfo | null> {
    return this.call<BridgeReportInfo | null>('readReport', { reportName });
  }

  async getMethodSource(className: string, methodName: string): Promise<BridgeMethodSource> {
    return this.call<BridgeMethodSource>('getMethodSource', { className, methodName });
  }

  async searchObjects(query: string, objectType?: string, maxResults?: number): Promise<BridgeSearchResult> {
    const params: Record<string, unknown> = { query };
    if (objectType) params.objectType = objectType;
    if (maxResults != null) params.maxResults = maxResults;
    return this.call<BridgeSearchResult>('searchObjects', params);
  }

  async listObjects(type: string): Promise<BridgeListResult> {
    return this.call<BridgeListResult>('listObjects', { type });
  }

  async findReferences(targetName: string, targetType?: string): Promise<BridgeReferenceResult> {
    const params: Record<string, unknown> = { targetName };
    if (targetType) params.targetType = targetType;
    return this.call<BridgeReferenceResult>('findReferences', params);
  }

  // Security, Menu Items, Table Extensions, Completion, Xref

  async readSecurityPrivilege(name: string): Promise<BridgeSecurityPrivilegeResult | null> {
    return this.call<BridgeSecurityPrivilegeResult | null>('readSecurityPrivilege', { name });
  }

  async readSecurityDuty(name: string): Promise<BridgeSecurityDutyResult | null> {
    return this.call<BridgeSecurityDutyResult | null>('readSecurityDuty', { name });
  }

  async readSecurityRole(name: string): Promise<BridgeSecurityRoleResult | null> {
    return this.call<BridgeSecurityRoleResult | null>('readSecurityRole', { name });
  }

  async readMenuItem(name: string, itemType?: string): Promise<BridgeMenuItemResult | null> {
    const params: Record<string, unknown> = { name };
    if (itemType) params.itemType = itemType;
    return this.call<BridgeMenuItemResult | null>('readMenuItem', params);
  }

  async readTableExtensions(baseTableName: string): Promise<BridgeTableExtensionListResult | null> {
    return this.call<BridgeTableExtensionListResult | null>('readTableExtensions', { baseTableName });
  }

  async getCompletionMembers(symbolName: string): Promise<BridgeCompletionResult | null> {
    return this.call<BridgeCompletionResult | null>('getCompletionMembers', { symbolName });
  }

  async findExtensionClasses(baseClassName: string): Promise<BridgeExtensionClassResult | null> {
    return this.call<BridgeExtensionClassResult | null>('findExtensionClasses', { baseClassName });
  }

  async findEventSubscribers(
    targetName: string,
    eventName?: string,
    handlerType?: string,
  ): Promise<BridgeEventSubscriberResult | null> {
    const params: Record<string, unknown> = { targetName };
    if (eventName) params.eventName = eventName;
    if (handlerType) params.handlerType = handlerType;
    return this.call<BridgeEventSubscriberResult | null>('findEventSubscribers', params);
  }

  /** Module (package) names the cross-reference database holds references for. */
  async listModules(): Promise<string[] | null> {
    const r = await this.call<{ modules?: string[] } | null>('listXrefModules', {});
    return r?.modules ?? null;
  }

  async findApiUsageCallers(apiName: string, limit?: number): Promise<BridgeApiUsageCallersResult | null> {
    const params: Record<string, unknown> = { apiName };
    if (limit) params.limit = limit;
    return this.call<BridgeApiUsageCallersResult | null>('findApiUsageCallers', params);
  }

  async getInfo(): Promise<BridgeInfoPayload> {
    return this.call<BridgeInfoPayload>('getInfo');
  }

  // Write-support methods

  /** Re-create the DiskProvider so newly written files are picked up. */
  async refreshProvider(): Promise<BridgeRefreshResult> {
    return this.call<BridgeRefreshResult>('refreshProvider');
  }

  /** Ask IMetadataProvider to read back an object — validates the XML is consumable. */
  async validateObject(objectType: string, objectName: string): Promise<BridgeValidateResult> {
    return this.call<BridgeValidateResult>('validateObject', { objectType, objectName });
  }

  /**
   * Read each AOT XML document with the metamodel's data contracts and serialize it
   * again. Elements the reader skipped are missing from the result (roundTripDrops.ts).
   */
  async roundTripXml(documents: string[]): Promise<BridgeRoundTripResult> {
    return this.call<BridgeRoundTripResult>('roundTripXml', { documents });
  }

  /** Check if an object exists in IMetadataProvider and return its model. */
  async resolveObjectInfo(objectType: string, objectName: string): Promise<BridgeResolveResult | null> {
    return this.call<BridgeResolveResult | null>('resolveObjectInfo', { objectType, objectName });
  }

  // Write operations

  /** Create a D365FO object via IMetadataProvider.Create() */
  async createObject(params: {
    objectType: string;
    objectName: string;
    modelName: string;
    declaration?: string;
    methods?: { name: string; source?: string }[];
    fields?: Record<string, unknown>[];
    fieldGroups?: Record<string, unknown>[];
    indexes?: Record<string, unknown>[];
    relations?: Record<string, unknown>[];
    values?: Record<string, unknown>[];
    properties?: Record<string, string>;
  }): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('createObject', params);
  }

  /**
   * Create a smart table via C# CreateSmartTable — all BP-smart defaults
   * (CacheLookup, FieldGroups, DeleteActions, TitleField, indexes) are auto-set in C#.
   */
  async createSmartTable(params: {
    objectName: string;
    modelName: string;
    tableGroup?: string;
    tableType?: string;
    label?: string;
    fields?: Record<string, unknown>[];
    extraFieldGroups?: Record<string, unknown>[];
    indexes?: Record<string, unknown>[];
    relations?: Record<string, unknown>[];
    methods?: { name: string; source?: string }[];
    extraProperties?: Record<string, string>;
  }): Promise<BridgeSmartTableResult> {
    return this.call<BridgeSmartTableResult>('createSmartTable', params);
  }

  /** Add or replace a method on a class or table via IMetadataProvider.Update() */
  async addMethod(objectType: string, objectName: string, methodName: string, sourceCode: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addMethod', { objectType, objectName, methodName, sourceCode });
  }

  /**
   * Add a field to a table, table-extension or data-entity-view-extension via
   * IMetadataProvider.Update(). dataField/dataSource select the data-entity mapped-field
   * path on the bridge side; fieldGroupName additionally appends it to a base-entity group.
   */
  async addField(objectName: string, fieldName: string, fieldType: string, edt?: string, mandatory?: boolean, label?: string, dataField?: string, dataSource?: string, fieldGroupName?: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addField', { objectName, fieldName, fieldType, edt, mandatory, label, dataField, dataSource, fieldGroupName });
  }

  /** Set a property on any object via IMetadataProvider.Update() */
  async setProperty(objectType: string, objectName: string, propertyPath: string, propertyValue: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('setProperty', { objectType, objectName, propertyPath, propertyValue });
  }

  /** Replace code within a method via IMetadataProvider.Update() */
  async replaceCode(objectType: string, objectName: string, methodName: string | undefined, oldCode: string, newCode: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('replaceCode', { objectType, objectName, methodName, oldCode, newCode });
  }

  /** Remove a method from a class, table, form, query, or view */
  async removeMethod(objectType: string, objectName: string, methodName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeMethod', { objectType, objectName, methodName });
  }

  /** Add an index to a table */
  async addIndex(tableName: string, indexName: string, fields?: string[], allowDuplicates?: boolean, alternateKey?: boolean): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addIndex', { objectName: tableName, indexName, fields, allowDuplicates, alternateKey });
  }

  /** Remove an index from a table */
  async removeIndex(tableName: string, indexName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeIndex', { objectName: tableName, indexName });
  }

  /** Add a full-text index to a table or table-extension (a separate collection from Indexes) */
  async addFullTextIndex(tableName: string, indexName: string, fields?: string[]): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addFullTextIndex', { objectName: tableName, indexName, fields });
  }

  /** Remove a full-text index from a table or table-extension */
  async removeFullTextIndex(tableName: string, indexName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeFullTextIndex', { objectName: tableName, indexName });
  }

  /** Add a Map membership to a table or table-extension */
  async addTableMapping(
    tableName: string,
    mapName: string,
    mappingTable?: string,
    connections?: Array<{ mapField?: string; mapFieldTo?: string }>,
  ): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addTableMapping', { objectName: tableName, mapName, mappingTable, connections });
  }

  /** Remove a Map membership from a table or table-extension */
  async removeTableMapping(tableName: string, mapName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeTableMapping', { objectName: tableName, mapName });
  }

  /**
   * Add a relation to a table.
   *
   * `properties` carries Cardinality / RelatedTableCardinality / RelationshipType —
   * real AxTableRelation properties the bridge now sets through the provider. They
   * used to be dropped on both sides, which is what raised
   * BPErrorTableRelationshipPropertiesCompleteness on a relation reported as added
   * (findings #5 / #35). An invalid value is rejected by the bridge with the list of
   * legal ones rather than silently ignored.
   */
  async addRelation(
    tableName: string,
    relationName: string,
    relatedTable: string,
    constraints?: Array<{ field?: string; relatedField?: string }>,
    properties?: { relationCardinality?: string; relatedTableCardinality?: string; relationshipType?: string },
  ): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addRelation', {
      objectName: tableName, relationName, relatedTable, constraints,
      relationCardinality: properties?.relationCardinality,
      relatedTableCardinality: properties?.relatedTableCardinality,
      relationshipType: properties?.relationshipType,
    });
  }

  /** Remove a relation from a table */
  async removeRelation(tableName: string, relationName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeRelation', { objectName: tableName, relationName });
  }

  /** Add a field group to a table */
  async addFieldGroup(tableName: string, groupName: string, label?: string, fields?: string[]): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addFieldGroup', { objectName: tableName, fieldGroupName: groupName, label, fields });
  }

  /** Remove a field group from a table */
  async removeFieldGroup(tableName: string, groupName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeFieldGroup', { objectName: tableName, fieldGroupName: groupName });
  }

  /** Add a field reference to an existing field group */
  async addFieldToFieldGroup(tableName: string, groupName: string, fieldName: string, extendBaseFieldGroup?: boolean): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addFieldToFieldGroup', { objectName: tableName, fieldGroupName: groupName, fieldName, extendBaseFieldGroup });
  }

  /** Modify properties of an existing field on a table */
  async modifyField(tableName: string, fieldName: string, properties?: Record<string, string>): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('modifyField', { objectName: tableName, fieldName, properties });
  }

  /** Rename a field on a table (also fixes index/fieldgroup/TitleField refs) */
  async renameField(tableName: string, oldName: string, newName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('renameField', { objectName: tableName, fieldName: oldName, fieldNewName: newName });
  }

  /** Remove a field from a table */
  async removeField(tableName: string, fieldName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeField', { objectName: tableName, fieldName });
  }

  /** Replace ALL fields on a table (clear + re-add) */
  async replaceAllFields(tableName: string, fields: Array<Record<string, unknown>>): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('replaceAllFields', { objectName: tableName, fields });
  }

  /** Add a value to an enum */
  async addEnumValue(enumName: string, valueName: string, value: number, label?: string, countryRegionCodes?: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addEnumValue', { objectName: enumName, enumValueName: valueName, enumValue: value, label, countryRegionCodes });
  }

  /** Modify an existing enum value's properties */
  async modifyEnumValue(enumName: string, valueName: string, properties?: Record<string, string>): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('modifyEnumValue', { objectName: enumName, enumValueName: valueName, properties });
  }

  /** Remove a value from an enum */
  async removeEnumValue(enumName: string, valueName: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('removeEnumValue', { objectName: enumName, enumValueName: valueName });
  }

  /** Add a control to a form */
  async addControl(formName: string, controlName: string, parentControl: string, controlType: string, dataSource?: string, dataField?: string, label?: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addControl', { objectName: formName, controlName, parentControl, controlType, controlDataSource: dataSource, controlDataField: dataField, label });
  }

  /** Add a data source to a form */
  async addDataSource(objectType: string, objectName: string, dsName: string, table: string, joinSource?: string, linkType?: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addDataSource', { objectType, objectName, dataSourceName: dsName, dataSourceTable: table, joinSource, linkType });
  }

  /** Add/update a field modification in a table-extension (override base-table field label/mandatory) */
  async addFieldModification(extensionName: string, fieldName: string, fieldLabel?: string, fieldMandatory?: boolean): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addFieldModification', { objectName: extensionName, fieldName, fieldLabel, fieldMandatory });
  }

  /** Add a menu item reference to a menu */
  async addMenuItemToMenu(menuName: string, menuItemToAdd: string, menuItemToAddType?: string): Promise<BridgeWriteResult> {
    return this.call<BridgeWriteResult>('addMenuItemToMenu', { objectName: menuName, menuItemToAdd, menuItemToAddType: menuItemToAddType ?? 'display' });
  }

  // Batch, Capabilities, Pattern Discovery

  /** Execute multiple write operations on a single object in one call */
  async batchModify(
    objectType: string,
    objectName: string,
    operations: BridgeBatchOperationRequest[]
  ): Promise<BridgeBatchOperationResult> {
    return this.call<BridgeBatchOperationResult>('batchModify', { objectType, objectName, operations });
  }

  /** Get structured capabilities map — lists available operations per object type */
  async getCapabilities(): Promise<BridgeCapabilities> {
    return this.call<BridgeCapabilities>('getCapabilities', {});
  }

  /** Discover available D365FO form patterns (runtime DLL or hardcoded fallback) */
  async discoverFormPatterns(): Promise<BridgeFormPatternDiscoveryResult> {
    return this.call<BridgeFormPatternDiscoveryResult>('discoverFormPatterns', {});
  }

  // Private helpers

  /**
   * Locate the bridge binary.
   *
   * An explicit path wins and is not second-guessed: it is how an npm install
   * finds a binary built outside the package (updating the package deletes
   * anything inside it, and the bridge has to be built per environment — see
   * the metamodel version check in Program.cs), and how one machine can point
   * several configurations at different builds.
   *
   * Everything else falls back to the in-installation search, unchanged.
   */
  private resolveBridgeExe(): string {
    const configured = this.options.bridgeExePath?.trim() || process.env.D365FO_BRIDGE_EXE_PATH?.trim();
    if (configured) {
      if (!fs.existsSync(configured)) {
        throw new Error(
          `Bridge exe not found at the configured path: ${configured}\n` +
          '  Set bridge.exePath (D365FO_BRIDGE_EXE_PATH) to the built binary, or clear it to auto-detect.'
        );
      }
      return configured;
    }

    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const candidates = bridgeExeCandidates();

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    throw new Error(
      `Bridge executable not found. Searched:\n${candidates.map(c => `  - ${c}`).join('\n')}\n` +
      // Absolute, so it runs from any directory; one invocation, because Windows
      // PowerShell 5.1 rejects `&&`. An npm install needs `-o` outside the
      // package, which only the CLI knows — `doctor` prints that form.
      `Build it with: dotnet build "${path.resolve(__dirname, '../../bridge/D365MetadataBridge/D365MetadataBridge.csproj')}" -c Release\n` +
      '  (npm install: run `d365fo-mcp doctor` for the command that builds outside the package.)'
    );
  }

  private rejectAllPending(error: Error): void {
    for (const [_id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

// Factory function — detects D365FO presence

/**
 * Attempt to create and initialize a BridgeClient.
 * Returns null if D365FO is not installed or the bridge exe is missing.
 *
 * This is a non-throwing factory — safe to call during server startup.
 */
export async function createBridgeClient(options: {
  axdb?: AxDbConfig;
  packagesPath?: string;
  referencePackagesPath?: string;
  additionalPackagesPaths?: string[];
  binPath?: string;
  bridgeExePath?: string;
  xrefServer?: string;
  xrefDatabase?: string;
  logFile?: string;
  resolveLaunchPaths?: BridgeClientOptions['resolveLaunchPaths'];
}): Promise<BridgeClient | null> {
  const packagesPath = options.packagesPath ?? detectPackagesPath();
  if (!packagesPath) {
    console.error(
      '[BridgeClient] No packagesPath detected — bridge disabled.\n' +
      '  Set "packagePath" in .mcp.json context, or "D365FO_PACKAGE_PATH" env var.\n' +
      '  Checked: options.packagesPath=' + (options.packagesPath ?? 'undefined') +
      ', D365FO_PACKAGE_PATH=' + (process.env.D365FO_PACKAGE_PATH ?? 'undefined') +
      ', PACKAGES_PATH=' + (process.env.PACKAGES_PATH ?? 'undefined')
    );
    return null;
  }

  console.error(`[BridgeClient] packagesPath=${packagesPath}, binPath=${options.binPath ?? 'auto'}`);

  const client = new BridgeClient({
    ...options,
    packagesPath,
  });

  try {
    const ready = await client.initialize();
    if (options.additionalPackagesPaths?.length && !ready.additionalPackagesPaths) {
      console.error('[BridgeClient] ⚠️ The built bridge does not know additional metadata roots — rebuild it with d365fo-mcp setup. Until then their objects are answered from the index.');
    }
    return client;
  } catch (err) {
    console.error(`[BridgeClient] Initialization failed: ${err}`);
    await client.dispose();
    return null;
  }
}

function detectPackagesPath(): string | null {
  // Canonical env vars take priority over well-known path probes. D365FO_PACKAGE_PATH can be set
  // in .env (traditional mode, loaded by dotenv at startup) or in the .mcp.json env{} block
  // (VS passes it to the subprocess). Both sources land in process.env equivalently.
  // PACKAGES_PATH is the legacy .env.example name.
  const candidates = [
    process.env.D365FO_PACKAGE_PATH ?? '',
    process.env.PACKAGES_PATH ?? '',
    // Whatever AosService volumes this machine actually has (C:, J:, K:, …)
    ...packagesRoots(),
  ].filter(Boolean);

  for (const p of candidates) {
    // Traditional: bin is directly under packagesPath
    if (fs.existsSync(path.join(p, 'bin', 'Microsoft.Dynamics.AX.Metadata.dll'))) {
      return p;
    }
  }
  return null;
}
