/**
 * What the UDE environment is doing, for get_workspace_info: the operation it is running now,
 * how the last deploy ended and which database sync it asked for, and whether local files are
 * newer than that deploy.
 *
 * Read-only and silent on every failure: not a UDE, no Dataverse URL, not signed in (this never
 * opens a sign-in page), a slow or throttled environment all yield "no section", never an error.
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { getDataverseAccessToken, readDataverseSettings } from '../../utils/dataverseAuth.js';
import {
  recentOperations, recentPackageSyncs, type DataverseClient, type OperationRecord, type PackageSync,
} from './udeSysTest.js';
import { DEFAULT_SYNC_STATE_FILE, lastRecordedDeploy } from './udeSyncScope.js';

const STATUS_TIMEOUT_MS = 4_000;
/** Below STATUS_TIMEOUT_MS, so a slow package read costs its own line and not the whole section. */
const SYNC_TIMEOUT_MS = 3_000;
/** Objects named on the sync line; a project can hold hundreds. */
const MAX_SYNC_NAMES = 10;

export interface UdeStatusDeps {
  client: DataverseClient;
  /** Folder of the package holding the workspace model; undefined when unknown. */
  packageDir?: string;
  stateFile?: string;
  /** How long to wait for the package records; for tests. */
  syncTimeoutMs?: number;
}

/** Files of the package modified after `since`, as `<AxType>/<Name>`; XppMetadata is skipped. */
export async function filesChangedSince(packageDir: string, since: number): Promise<string[]> {
  const changed: string[] = [];
  let models;
  try {
    models = await readdir(packageDir, { withFileTypes: true });
  } catch {
    return changed;
  }
  for (const model of models) {
    if (!model.isDirectory() || /^(xppmetadata|descriptor)$/i.test(model.name)) continue;
    let types;
    try {
      types = await readdir(path.join(packageDir, model.name), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const type of types) {
      if (!type.isDirectory() || !type.name.startsWith('Ax')) continue;
      let files;
      try {
        files = await readdir(path.join(packageDir, model.name, type.name), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.isFile() || !file.name.toLowerCase().endsWith('.xml')) continue;
        try {
          if ((await stat(path.join(packageDir, model.name, type.name, file.name))).mtimeMs > since) {
            changed.push(`${type.name}/${path.basename(file.name, '.xml')}`);
          }
        } catch { /* removed while scanning */ }
      }
    }
  }
  return changed.sort();
}

const stamp = (iso: string) => iso.slice(0, 16).replace('T', ' ') + ' UTC';
const isDeploy = (o: OperationRecord) => /deploy/i.test(o.name);

/** `Tables: A, B; TableExtensions: C` from the recorded JSON, or undefined when it names nothing. */
function namedInSync(value: string | undefined): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value ?? '');
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const groups: string[] = [];
  let total = 0;
  let shown = 0;
  for (const [list, entries] of Object.entries(parsed)) {
    if (!Array.isArray(entries)) continue;
    const names = entries.filter((n): n is string => typeof n === 'string');
    total += names.length;
    const kept = names.slice(0, MAX_SYNC_NAMES - shown);
    shown += kept.length;
    if (kept.length > 0) groups.push(`${list}: ${kept.join(', ')}`);
  }
  if (total === 0) return undefined;
  return groups.join('; ') + (total > shown ? `; and ${total - shown} more` : '');
}

/**
 * What a deploy's database sync covered. Worded as what was asked for: the record holds the
 * request, and the line above it says whether the deploy succeeded.
 */
export function describePackageSync(sync: PackageSync): string | undefined {
  const named = namedInSync(sync.value);
  switch (sync.option) {
    case 0: return 'none, the deploy changed no table in the database';
    case 1: return 'full, the whole database';
    case 2: return `whole modules only${named ? ` - ${named}` : ''}`;
    case 3: return named ? `only these objects - ${named}` : 'incremental, no objects recorded';
    default: return undefined;
  }
}

/** The package records, or [] when they cannot be read in time: the sync line is an extra. */
async function packageSyncs(client: DataverseClient, timeoutMs: number): Promise<PackageSync[]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<PackageSync[]>(resolve => { timer = setTimeout(() => resolve([]), timeoutMs); });
  try {
    return await Promise.race([recentPackageSyncs(client).catch(() => []), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The status lines (at most four), or [] when nothing is known. */
export async function udeEnvironmentStatusLines(deps: UdeStatusDeps): Promise<string[]> {
  // Asked together: the section is bounded in time, so the second read must not add to the first.
  const [ops, syncs] = await Promise.all([
    recentOperations(deps.client),
    packageSyncs(deps.client, deps.syncTimeoutMs ?? SYNC_TIMEOUT_MS),
  ]);
  const lines: string[] = [];
  const running = ops.filter(o => o.active).reverse();
  lines.push(running.length > 0
    ? `Running now      : ${running.map(o => `${o.name} (since ${stamp(o.startedAt)})`).join(', ')}` +
      ' - one operation at a time: others wait, and the web endpoint may answer HTTP 503'
    : 'Running now      : nothing');
  const last = ops.find(o => !o.active && isDeploy(o));
  if (last) {
    lines.push(`Last deploy      : ${last.status ?? 'finished'}, ${stamp(last.endedAt ?? last.startedAt)}`);
    const sync = syncs.find(s => s.correlationId === last.correlationId);
    const described = sync && describePackageSync(sync);
    if (described) lines.push(`Sync requested   : ${described}`);
  }
  if (deps.packageDir) {
    // Our own record of when a deploy was sent is the better reference; the environment's
    // start time of the last deploy is the fallback.
    const recorded = await lastRecordedDeploy(
      deps.client.url, path.basename(deps.packageDir), deps.stateFile ?? DEFAULT_SYNC_STATE_FILE);
    const since = recorded ?? (last ? Date.parse(last.startedAt) : undefined);
    if (since !== undefined && Number.isFinite(since)) {
      const newer = await filesChangedSince(deps.packageDir, since);
      lines.push(newer.length === 0
        ? 'Local vs deploy  : no local file is newer than the last deploy'
        : `Local vs deploy  : ${newer.length} local file(s) newer than the last deploy, so tests run against an ` +
          `older build: ${newer.slice(0, 3).join(', ')}${newer.length > 3 ? ', ...' : ''}`);
    }
  }
  return lines;
}

/**
 * The section for the real environment, or [] on anything but a signed-in UDE. Bounded in time
 * so the first call of a session is never held up by a slow environment. `override` is for tests.
 */
export async function udeEnvironmentSection(
  packageDirOf: () => Promise<string | undefined>,
  override?: Partial<UdeStatusDeps>,
  timeoutMs: number = STATUS_TIMEOUT_MS,
): Promise<string[]> {
  try {
    const settings = readDataverseSettings();
    if (!settings && !override?.client) return [];
    const client: DataverseClient = override?.client ?? {
      url: settings!.url,
      getToken: () => getDataverseAccessToken(settings!, undefined, { silentOnly: true }),
    };
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<string[]>(resolve => { timer = setTimeout(() => resolve([]), timeoutMs); });
    try {
      const work = (async () => udeEnvironmentStatusLines({
        ...override, client, packageDir: override?.packageDir ?? await packageDirOf().catch(() => undefined),
      }))().catch(() => [] as string[]);
      const lines = await Promise.race([work, timeout]);
      return lines.length > 0 ? ['', '## UDE environment', ...lines] : [];
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}
