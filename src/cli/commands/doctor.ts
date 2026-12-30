/**
 * `d365fo-mcp doctor` — environment and installation health check.
 *
 * Verifies everything SETUP.md lists as a prerequisite and prints a fix for
 * each failed check. Exit code 1 when a hard failure is found (something that
 * prevents the server from working at all), 0 otherwise.
 */
import * as fs from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { p } from '../ui.js';
import { SQL_DATA_NOTICE } from '../../config/axdbSql.js';
import { serializeValue, settingByPath } from '../../config/settings.js';
import { xrefSetupAdvice } from '../../config/xrefSetup.js';
import { SqliteXrefProvider } from '../../xref/sqliteXrefProvider.js';
import { compareCoverage } from '../../xref/xrefCoverage.js';
import { xrefSqliteCounting } from '../../xref/xrefSource.js';
import { bridgeFreshness, type BridgeFreshness } from '../bridgeSources.js';
import { bridgeBuildCommand, dataRoot, installMode, isWindows, paths, repoRoot } from '../context.js';
import { commandExists } from '../exec.js';
import { freeBytes, requiredFreeMB, sizeLimitMB } from '../../tools/sdlc/trace/capture.js';
import { isLegacyInstanceLayout, listInstances, type Instance } from '../instances.js';
import { checkRelease } from '../npmRegistry.js';
import { conflictingLegacyValues, readPath, readSetting, settingSource, type SettingsStore } from '../settingsStore.js';
import { bridgeBinPath, instanceTarget, rootTarget, type Target } from '../target.js';
import { isXppConfigStale, listXppConfigs, resolvePinnedXppConfig, xppConfigDir } from '../xppConfig.js';
import { describePackagesRootScan, packagesRoots } from '../../utils/packagesRoot.js';
import { sameRoot, splitPathList } from '../../utils/additionalMetadataPaths.js';
import { lexicalNorm, realNorm, startsUnder } from '../../utils/pathForms.js';
import { scanDescriptors } from '../../metadata/modelInventory.js';
import { autoDetectD365Project } from '../../utils/workspaceDetector.js';
import { describeWorkspaceDetection } from '../../utils/workspaceDetectionStatus.js';
import { inferPrefixFromObjectNames } from '../../utils/modelPrefixInference.js';

type Severity = 'ok' | 'warn' | 'fail' | 'info';

interface CheckResult {
  severity: Severity;
  message: string;
  fix?: string;
}

const REQUIRED_NODE_MAJOR = 24;
/**
 * How to reach the wizard from here. `npm run setup` only exists in a checkout
 * — an npm install has no package scripts of its own to run.
 */
const SETUP_COMMAND = installMode === 'git' ? 'npm run setup' : 'd365fo-mcp setup';
/** Below this size the index is almost certainly incomplete (SETUP.md troubleshooting). */
const MIN_HEALTHY_DB_BYTES = 100 * 1024 * 1024;

function report(r: CheckResult): void {
  const line = r.fix ? `${r.message}\n   fix: ${r.fix}` : r.message;
  if (r.severity === 'ok') p.log.success(line);
  else if (r.severity === 'warn') p.log.warn(line);
  else if (r.severity === 'fail') p.log.error(line);
  else p.log.info(line);
}

function checkDb(store: SettingsStore, defaultDb: string, label: string): CheckResult {
  const dbPath = readPath(store, settingByPath('index.dbPath')!, defaultDb);
  if (!fs.existsSync(dbPath)) {
    return {
      severity: 'warn',
      message: `${label}: database not found (${dbPath})`,
      fix: 'd365fo-mcp index — not needed for hybrid/azure-client setups',
    };
  }
  const size = fs.statSync(dbPath).size;
  const mb = (size / 1024 / 1024).toFixed(0);
  if (size < MIN_HEALTHY_DB_BYTES) {
    return {
      severity: 'warn',
      message: `${label}: database is only ${mb} MB — index looks incomplete`,
      fix: 'd365fo-mcp index',
    };
  }
  return { severity: 'ok', message: `${label}: database OK (${mb} MB)` };
}

/** The structured config the setup wizard writes — absent means never set up. */
function checkConfig(target: Target, label: string): CheckResult {
  const unreadable = target.store.unreadable ?? [];
  if (unreadable.length > 0) {
    // The server starts on defaults and only logs this; `index`, `setup` and
    // `config` refuse to run until it is fixed.
    return {
      severity: 'fail',
      message: `${label}: configuration cannot be read completely — ${unreadable.map(u => `${u.file}: ${u.error}`).join('; ')}`,
      fix: 'repair the file (in JSON a Windows path needs \\\\ or /); until then the server runs without the settings in it and `d365fo-mcp index` refuses to run',
    };
  }
  if (fs.existsSync(target.store.configPath)) {
    const shown = relative(dataRoot(), target.store.configPath) || target.store.configPath;
    return { severity: 'ok', message: `${label}: configuration present (${shown})` };
  }
  if (target.envFile) {
    return {
      severity: 'warn',
      message: `${label}: no d365fo-mcp.json — running on the legacy .env only`,
      fix: `${SETUP_COMMAND} — imports the .env and writes the structured config`,
    };
  }
  return {
    severity: 'info',
    message: `${label}: not configured — fine when everything comes from the .mcp.json env block`,
    fix: SETUP_COMMAND,
  };
}

/**
 * The configured packages root against what the machine actually has.
 *
 * A packagePath pointing at a drive this image does not use is the failure
 * behind "setup can't find the namespaces" (#769) — the index then builds from
 * nothing and every lookup comes back empty, with no error saying why. Naming
 * the detected volume turns that into a one-line fix.
 */
function checkPackagesRoot(store: SettingsStore, label: string): CheckResult[] {
  if (!isWindows) return [];

  const detected = packagesRoots();
  const configured = String(readSetting(store, settingByPath('environment.packagePath')!) ?? '').trim();
  if (!configured) {
    // UDE resolves its roots from the XPP config, so silence here is normal.
    if (detected.length === 0) return [];
    return [{
      severity: 'info',
      message: `${label}: packages root not configured — the server will use ${detected[0]}`,
    }];
  }
  return checkPathSetting(store, label, 'environment.packagePath');
}

/**
 * One configured path setting against what the machine actually has.
 *
 * Unset is silent: for the two UDE roots that is the normal and recommended
 * state (they resolve live from the active XPP config, which is how the server
 * notices a platform update), and packagePath has its own not-configured
 * branch above.
 */
function checkPathSetting(store: SettingsStore, label: string, settingPath: string): CheckResult[] {
  if (!isWindows) return [];

  const setting = settingByPath(settingPath)!;
  const facts = PATH_FACTS[settingPath];
  const configured = String(readSetting(store, setting) ?? '').trim();
  if (!configured) return [];
  if (fs.existsSync(configured)) {
    return [{ severity: 'ok', message: `${label}: ${facts.humanName} OK (${configured})` }];
  }
  return [{
    severity: 'fail',
    ...missingPathFix(
      setting,
      facts,
      label,
      configured,
      environmentKind(store),
      settingSource(store, setting) === 'env',
    ),
  }];
}

/** Classic AOSService VM, or Unified Developer Experience. */
export type EnvKind = 'traditional' | 'ude';

/**
 * Which of the two this install is. The configured value wins; with nothing
 * configured this falls back to the same XPP-config detection the server itself
 * uses (see environment.type in config/settings.ts), so doctor's diagnosis
 * matches the runtime's behaviour rather than a second guess at it.
 */
function environmentKind(store: SettingsStore): EnvKind {
  const configured = String(readSetting(store, settingByPath('environment.type')!) ?? '').trim().toLowerCase();
  if (configured === 'ude' || configured === 'traditional') return configured;
  return listXppConfigs().length > 0 ? 'ude' : 'traditional';
}

/**
 * What a path setting IS, so that "this folder is missing" can name the right
 * cause and the right cure for it.
 *
 * Without this the three settings shared one message, and it fitted only one of
 * them: `packagePath` on UDE. It told a traditional VM that its packages root
 * is "normally auto-detected from the active XPP config" (it is not — the drive
 * scan finds it), and it offered `<drive>:\AosService\PackagesLocalDirectory`,
 * a traditional-VM artifact, as the value to give the UDE ModelStoreFolder and
 * FrameworkDirectory.
 *
 * `autoSource` is the load-bearing one: a stale pin is only a *stale pin* where
 * something would otherwise resolve the value live. Where nothing would, the
 * pin is the configuration, and telling the user to delete it is telling them
 * to break their install — `customPackagesPath` on a traditional VM is exactly
 * that case, the documented fix for junction layouts (docs/MCP_CONFIG.md).
 */
interface PathFacts {
  humanName: string;
  /** How the value resolves when nothing pins it, or null when nothing does. */
  autoSource(kind: EnvKind): string | null;
  /** Values doctor can actually propose — empty when it has no way to know one. */
  candidates(kind: EnvKind): string[];
  /** What the setting ought to point at, in words. */
  target(kind: EnvKind): string;
  /** Extra context line when there is no candidate to name, or null. */
  note(kind: EnvKind): string | null;
}

export const PATH_FACTS: Record<string, PathFacts> = {
  'environment.packagePath': {
    humanName: 'packages root',
    autoSource: kind => kind === 'ude'
      ? 'the active XPP config'
      : (packagesRoots().length > 0 ? 'the drive scan for AosService\\PackagesLocalDirectory' : null),
    // On UDE the XPP config is the authority; a stray empty C:\AosService stub
    // is exactly the wrong thing to propose there.
    candidates: kind => kind === 'ude' ? [] : packagesRoots(),
    target: () => "this machine's PackagesLocalDirectory",
    note: kind => kind === 'ude' ? null : describePackagesRootScan(),
  },
  'environment.customPackagesPath': {
    humanName: 'custom X++ root',
    // Traditional: not auto-detected at all. It is a deliberate pin naming the
    // repo that holds custom metadata outside PackagesLocalDirectory.
    autoSource: kind => kind === 'ude' ? 'the active XPP config (ModelStoreFolder)' : null,
    candidates: () => [],
    target: kind => kind === 'ude'
      ? 'the ModelStoreFolder of the active XPP config'
      : 'the folder your custom model metadata actually lives in',
    note: () => null,
  },
  'environment.microsoftPackagesPath': {
    humanName: 'Microsoft X++ root',
    autoSource: kind => kind === 'ude' ? 'the active XPP config (FrameworkDirectory)' : null,
    candidates: () => [],
    target: () => 'the read-only Microsoft packages folder (FrameworkDirectory)',
    note: kind => kind === 'ude' ? null : 'this setting applies to UDE installs only',
  },
};

/**
 * "Path setting points at a folder that isn't there" — with the cause named.
 *
 * A value pinned by the legacy .env instead of the JSON config is the likely bug
 * whenever something else would have resolved it live: the .env copy goes stale
 * the moment a platform update moves the folder, and it keeps outranking the
 * now-correct detection at every startup (see configManager's envContext, which
 * reads these env vars before consulting the XPP config). The server then dies
 * with "C# bridge unavailable (ude)" and nothing points at the .env.
 *
 * Pure — every input is passed in — so the messages can be tested without a
 * Windows box, an XPP config or a real .env.
 */
export function missingPathFix(
  setting: import('../../config/settings.js').Setting,
  facts: PathFacts,
  label: string,
  configured: string,
  kind: EnvKind,
  pinnedByEnv: boolean,
): Omit<CheckResult, 'severity'> {
  const auto = facts.autoSource(kind);
  const candidates = facts.candidates(kind);
  const note = candidates.length > 0 ? `found instead: ${candidates.join(', ')}` : facts.note(kind);

  const message = `${label}: ${facts.humanName} does not exist (${configured})` +
    (pinnedByEnv ? `\n   pinned by legacy .env (${setting.env}), not the JSON config` : '') +
    (note ? `\n   ${note}` : '');

  // Deleting the key IS the whole fix here: the value it hides is already right.
  if (pinnedByEnv && auto) {
    return {
      message,
      fix: `remove ${setting.env} from .env — ${facts.humanName} is resolved from ${auto}, and a hardcoded ` +
        `copy silently overrides that once a platform update moves or deletes the folder`,
    };
  }
  const dropEnvFirst = pinnedByEnv ? `remove ${setting.env} from .env, then set` : `set`;
  if (candidates.length > 0) {
    return { message, fix: `${dropEnvFirst} ${setting.path} to ${candidates[0]} (${SETUP_COMMAND})` };
  }
  if (auto) {
    // Naming `target` again here would only repeat `auto` in other words — on
    // UDE the folder to point at IS the one the XPP config would have supplied.
    return {
      message,
      fix: `clear ${setting.path} so it resolves from ${auto}, or repoint it if this install genuinely ` +
        `keeps ${facts.humanName} elsewhere (${SETUP_COMMAND})`,
    };
  }
  // Nothing would resolve this value on its own, so the pin is the configuration
  // — it needs correcting, not deleting.
  return {
    message,
    fix: `point ${setting.path} at ${facts.target(kind)} (${SETUP_COMMAND})` +
      (pinnedByEnv ? `, and note that ${setting.env} in .env currently outranks the JSON config` : ''),
  };
}

/**
 * Which detection source resolves the workspace — and which model it lands on.
 *
 * The server's own log used to say only that detection had failed, from a pass
 * that ran before its sources were up; the user then had to infer the real
 * resolution from an unrelated tool error (#833). Running the same detector here
 * states the answer outright, and names every source it looked at when there
 * isn't one.
 */
async function checkWorkspaceDetection(
  store: SettingsStore,
  label: string,
): Promise<{ modelName: string | null; checks: CheckResult[] }> {
  const configuredModel = String(readSetting(store, settingByPath('workspace.modelName')!) ?? '').trim();
  const workspacePath = String(readSetting(store, settingByPath('workspace.path')!) ?? '').trim();

  if (configuredModel) {
    return {
      modelName: configuredModel,
      checks: [{
        severity: 'ok',
        message: `${label}: model "${configuredModel}" comes from configuration (workspace.modelName) — no auto-detection needed`,
      }],
    };
  }

  const detected = await autoDetectD365Project(workspacePath || undefined);
  if (!detected) {
    return {
      modelName: null,
      checks: [{
        severity: 'warn',
        message: `${label}: ${describeWorkspaceDetection()}`,
        fix: `set workspace.modelName / workspace.projectPath (${SETUP_COMMAND}), or point workspace.solutionsPath at your solutions root`,
      }],
    };
  }
  return {
    modelName: detected.modelName,
    checks: [{
      severity: 'ok',
      message: `${label}: model "${detected.modelName}" detected from ${detected.detectionSource ?? 'auto-detection'}` +
        (detected.projectPath ? `\n   project: ${detected.projectPath}` : ''),
    }],
  };
}

/**
 * The configured prefix against the one the model's own objects use.
 *
 * These two disagreeing is normal — a single configured prefix cannot be right
 * for every model — but the server resolves the model's own naming ABOVE the
 * configuration, so a user reading only their config has the wrong answer. State
 * both, and how to pin the configured one.
 *
 * `pinned` is naming.prefixSource=config. This check used to call the inference
 * directly and so never saw it — modelPrefixInference reads it in
 * getInferredModelPrefix, one level above inferPrefixFromObjectNames — which
 * meant a user who had already pinned the prefix was still told their model's
 * naming wins (it does not) and offered the fix they had already applied (#893).
 */
export function checkPrefixResolution(
  configuredPrefix: string,
  modelName: string | null,
  modelObjectNames: string[],
  label: string,
  pinned = false,
  noPrefix = false,
  asGiven = false,
): CheckResult[] {
  // naming.prefixSource=as-given (#1134): the server renames nothing, so there is
  // no prefix or token to check — the convention lives in the instruction file.
  if (asGiven) {
    return [{
      severity: 'ok',
      message: `${label}: names as given (naming.prefixSource=as-given) — nothing is prefixed or renamed, ` +
        `extensions included; the convention is the one in the project's instruction file` +
        (configuredPrefix ? ` (naming.prefix "${configuredPrefix}" is not applied)` : ''),
    }];
  }
  // naming.prefixSource=none: no prefix by decision (#1085), so there is nothing
  // to infer, pin or warn about — only what the server does instead.
  if (noPrefix) {
    if (configuredPrefix) {
      return [{
        severity: 'warn',
        message: `${label}: naming.prefixSource=none ignores naming.prefix "${configuredPrefix}" — new objects ` +
          `get no prefix; extensions embed the model name`,
        fix: `clear naming.prefix, or set naming.prefixSource=model/config to use it (${SETUP_COMMAND})`,
      }];
    }
    return [{
      severity: 'ok',
      message: `${label}: no prefix (naming.prefixSource=none) — new objects keep the name as given; ` +
        `extensions embed the model name${modelName ? ` ("${modelName}")` : ''}`,
    }];
  }
  const inferred = modelName ? inferPrefixFromObjectNames(modelObjectNames, modelName) : null;
  const bare = (s: string) => s.replace(/_+$/, '').toLowerCase();

  if (pinned) {
    // Inference is off, so naming.prefix is the whole answer — and an empty one
    // is worse here than anywhere else: pinning it leaves nothing to fall back
    // to but the model name.
    if (!configuredPrefix) {
      return [{
        severity: 'warn',
        message: `${label}: naming.prefixSource=config pins the configured prefix, but naming.prefix is empty ` +
          `— new objects will be prefixed with the model name`,
        fix: `set naming.prefix to your ISV prefix (${SETUP_COMMAND})`,
      }];
    }
    const ignored = inferred?.regular && bare(inferred.regular) !== bare(configuredPrefix)
      ? ` — model "${modelName}"'s objects use "${inferred.regular}", ignored while the prefix is pinned`
      : '';
    return [{
      severity: 'ok',
      message: `${label}: prefix "${configuredPrefix}" (naming.prefix, pinned by naming.prefixSource=config)${ignored}`,
    }];
  }

  if (!inferred?.regular) {
    if (!configuredPrefix) {
      return [{
        severity: 'warn',
        message: `${label}: no prefix configured and none inferable — new objects will be prefixed with the model name`,
        fix: `set naming.prefix to your ISV prefix, or naming.prefixSource=none for no prefix at all (${SETUP_COMMAND})`,
      }];
    }
    return [{ severity: 'ok', message: `${label}: prefix "${configuredPrefix}" (naming.prefix)` }];
  }
  if (!configuredPrefix || bare(inferred.regular) === bare(configuredPrefix)) {
    return [{
      severity: 'ok',
      message: `${label}: prefix "${inferred.regular}" — model "${modelName}"'s own objects and the configuration agree`,
    }];
  }
  return [{
    severity: 'warn',
    message: `${label}: prefix conflict — model "${modelName}"'s objects use "${inferred.regular}" ` +
      `(${inferred.coverage}/${inferred.sampleSize}), naming.prefix says "${configuredPrefix}". ` +
      `The model's own naming wins, so new objects are named "${inferred.regular}…".`,
    fix: `set naming.prefixSource=config to pin the configured value instead (${SETUP_COMMAND}, or ` +
      `EXTENSION_PREFIX_SOURCE=config in the environment)`,
  }];
}

/**
 * The object names doctor infers a prefix from. Read straight out of the symbol
 * index through the very function the server's inference uses, and empty
 * whenever there is no index to read, which is not a prefix problem.
 *
 * Sharing the implementation is not tidiness. The copy that used to live here
 * had drifted to a query the planner answers with the parent_name index — 483 s
 * cold on a production database — so `d365fo-mcp doctor`, which is what a user
 * runs precisely BECAUSE the server looks stuck, hung in the same place for the
 * same reason, and sampled different rows than the server it was diagnosing.
 */
async function modelObjectNames(dbPath: string, modelName: string): Promise<string[]> {
  if (!fs.existsSync(dbPath)) return [];
  try {
    const { default: Database } = await import('../../database/sqlite.js');
    const { readModelObjectNames } = await import('../../metadata/symbolIndex.js');
    const db = new Database(dbPath, { readonly: true });
    try {
      return readModelObjectNames(db, modelName);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** A legacy .env that disagrees with the config is a trap: the config wins. */
function legacyEnvChecks(target: Target, label: string): CheckResult[] {
  if (!target.envFile || !fs.existsSync(target.store.configPath)) return [];
  const conflicts = conflictingLegacyValues(target.store);
  if (conflicts.length === 0) {
    return [{ severity: 'info', message: `${label}: legacy .env present but not contradicting the config` }];
  }
  return [{
    severity: 'warn',
    message: `${label}: .env and d365fo-mcp.json disagree — the JSON config wins:\n` +
      conflicts.map(c => `   ${c.setting.env}: .env=${c.envValue} · config=${c.configValue}`).join('\n'),
    fix: 'delete the stale keys from .env (or the whole file once the config is complete)',
  }];
}

/**
 * An instance whose config still lives under instances/<name>/config/.
 * It runs, so this is not a failure — but the docs, the template and
 * add-instance.ps1 all name the top-level path, so following any of them
 * points D365FO_CONFIG at a file that does not exist and the server starts on
 * defaults instead. Say which file is real and how to end up where the docs
 * already claim it is.
 */
function layoutChecks(inst: Instance): CheckResult[] {
  if (!isLegacyInstanceLayout(inst)) return [];
  const target = resolve(inst.dir, 'd365fo-mcp.json');
  return [{
    severity: 'warn',
    message: `Instance '${inst.name}': config is in the old layout (${inst.configFile}) — the docs all say ${target}`,
    fix: `d365fo-mcp instance upgrade ${inst.name} moves it, or move d365fo-mcp.json and secrets.json up one level by hand`,
  }];
}

/** Package folders with a descriptor directly under `root`, lowercase name to name. */
function packagesOf(root: string): Map<string, string> {
  const found = new Map<string, string>();
  try {
    for (const name of fs.readdirSync(root)) {
      if (fs.existsSync(join(root, name, 'Descriptor'))) found.set(name.toLowerCase(), name);
    }
  } catch { /* reported by the caller as missing or empty */ }
  return found;
}

/** True when one folder is the other or lies in it, with junctions followed. */
function overlaps(a: string, b: string): boolean {
  const forms = (p: string) => [lexicalNorm(p), realNorm(p)].filter(Boolean).map(f => f.toLowerCase());
  return forms(a).some(x => forms(b).some(y => startsUnder(x, y) || startsUnder(y, x)));
}

/**
 * The read-only roots of environment.additionalMetadataPaths: there, holding packages, and
 * not the writable root itself. A root that covers the writable one makes every write fail,
 * and a package in two roots is read from the first, so both are named here.
 */
export function checkAdditionalRoots(store: SettingsStore, label: string): CheckResult[] {
  const setting = settingByPath('environment.additionalMetadataPaths')!;
  // The server reads the real environment first.
  const raw = process.env[setting.env]?.trim() || readSetting(store, setting);
  const listed = Array.isArray(raw) ? raw.map(String) : splitPathList(raw === undefined ? undefined : String(raw));
  const roots = listed.map(r => r.trim()).filter(Boolean).map(r => resolve(store.baseDir, r));
  if (roots.length === 0) return [];

  const xpp = resolvePinnedXppConfig(store);
  const configured = (path: string) => readPath(store, settingByPath(path)!, '');
  const packagePath = configured('environment.packagePath');
  const writable = configured('environment.customPackagesPath') || xpp?.modelStoreFolder || packagePath;
  const microsoft = configured('environment.microsoftPackagesPath') || xpp?.frameworkDirectory || packagePath;

  const out: CheckResult[] = [];
  const earlier: { root: string; packages: Map<string, string> }[] =
    writable ? [{ root: writable, packages: packagesOf(writable) }] : [];
  for (const root of roots) {
    const name = `${label}: additional metadata root ${root}`;
    if (!fs.existsSync(root)) {
      out.push({
        severity: 'fail',
        message: `${name} does not exist — its models are not indexed`,
        fix: `correct ${setting.path} (${setting.env}), then: d365fo-mcp index`,
      });
      continue;
    }
    if (writable && overlaps(root, writable)) {
      out.push({
        severity: 'fail',
        message: `${name} overlaps the writable root ${writable} — writes in the shared folders are refused`,
        fix: `list only folders outside the writable root in ${setting.path}`,
      });
      continue;
    }
    const clash = [microsoft, ...earlier.slice(writable ? 1 : 0).map(e => e.root)].find(o => o && overlaps(root, o));
    if (clash) {
      out.push({
        severity: 'warn',
        message: `${name} ${sameRoot(root, clash) ? 'repeats' : 'overlaps'} ${clash}`,
        fix: `list every folder once in ${setting.path}`,
      });
      continue;
    }
    const packages = packagesOf(root);
    if (packages.size === 0) {
      out.push({
        severity: 'warn',
        message: `${name} holds no package (no <Package>\\Descriptor folder)`,
        fix: `point ${setting.path} at the folder that contains the package folders`,
      });
      continue;
    }
    const doubles = [...packages].flatMap(([key, pkg]) => {
      const holder = earlier.find(e => e.packages.has(key));
      return holder ? [`${pkg} (used from ${holder.root})`] : [];
    });
    earlier.push({ root, packages });
    if (doubles.length > 0) {
      out.push({
        severity: 'warn',
        message: `${name}: ${doubles.length} package(s) also in an earlier root, which wins: ${doubles.slice(0, 5).join(', ')}` +
          (doubles.length > 5 ? ', …' : ''),
        fix: `remove one copy, or change the order in ${setting.path}`,
      });
      continue;
    }
    const models = scanDescriptors([root]).models.length;
    out.push({ severity: 'ok', message: `${name} OK, read-only (${packages.size} package(s), ${models} model(s))` });
  }
  return out;
}

/**
 * A SQL server configured while SQL itself stays off.
 *
 * axdb_sql is published only when sql.enabled is true AND a server is set
 * (isAxDbConfigured). The wizard writes both together, but a config edited by
 * hand can carry the server alone — and then the tool is simply absent, with
 * nothing saying why.
 *
 * Same precedence the server applies (loadEnv): a variable the real environment
 * defines — even as empty — outranks the config file. A config value is read the
 * way the server projects it onto the environment (serializeValue), so a quoted
 * `"false"` is off here exactly as it is at runtime.
 */
export function checkSqlSwitch(
  store: SettingsStore,
  label: string,
  env: NodeJS.ProcessEnv = process.env,
): CheckResult | null {
  const effective = (settingPath: string): { value: string; fromEnv: boolean } => {
    const setting = settingByPath(settingPath)!;
    if (env[setting.env] !== undefined) return { value: env[setting.env]!.trim(), fromEnv: true };
    return { value: (serializeValue(setting, readSetting(store, setting)) ?? '').trim(), fromEnv: false };
  };
  const server = effective('sql.server');
  const enabled = effective('sql.enabled');
  if (!server.value) return null;
  if (/^(true|1|yes|on)$/i.test(enabled.value)) return null;
  const where = (fromEnv: boolean, name: string) => (fromEnv ? `${name} (environment)` : name);
  return {
    severity: 'warn',
    message:
      `${label}: ${where(server.fromEnv, 'sql.server')} is set (${server.value}) but ` +
      `${where(enabled.fromEnv, 'sql.enabled')} is not true — axdb_sql is not published`,
    fix: enabled.fromEnv
      ? 'set D365FO_SQL_ENABLED=true in the environment that starts the server, or remove it so the config file decides. ' + SQL_DATA_NOTICE
      : `set sql.enabled to true in ${store.configPath}, or run: d365fo-mcp config sql. ${SQL_DATA_NOTICE}`,
  };
}

/**
 * On UDE, `build_d365fo_project(deploy)` deploys through Power Platform Tools for Visual
 * Studio's library. It is a UDE prerequisite, so its absence only costs the deploy option.
 */
export function checkPowerPlatformTools(dirs: readonly string[]): CheckResult {
  return dirs.length > 0
    ? { severity: 'ok', message: `UDE: Power Platform Tools for Visual Studio found (deploy available): ${dirs[0]}` }
    : {
      severity: 'warn',
      message: 'UDE: Power Platform Tools for Visual Studio not found — build_d365fo_project cannot deploy to the environment',
      fix: 'install Power Platform Tools from the Visual Studio Marketplace (a UDE prerequisite)',
    };
}

/**
 * The symbol index is SQLite, served by node:sqlite — core since Node 22, and
 * the reason this package has no native dependency and installs without
 * lifecycle scripts. Two things can still be absent on an unusual runtime: the
 * module itself (Node older than our `engines` floor, which npm only warns
 * about) and FTS5, which every search query needs and which a custom Node build
 * can omit. Both would otherwise first surface as a failing tool call.
 */
async function checkSqliteEngine(): Promise<CheckResult> {
  try {
    const { default: Database } = await import('../../database/sqlite.js');
    const db = new Database(':memory:');
    try {
      db.exec('CREATE VIRTUAL TABLE probe USING fts5(content)');
    } finally {
      db.close();
    }
    return { severity: 'ok', message: 'node:sqlite available with FTS5' };
  } catch (err) {
    const detail = err instanceof Error ? err.message.split('\n')[0] : String(err);
    return {
      severity: 'fail',
      message: `node:sqlite unusable — ${detail}`,
      fix: `install Node 24 or newer (running ${process.version})`,
    };
  }
}

/**
 * Tracing switched on: where captures will go and whether that drive can take one.
 *
 * A capture of a busy batch grows by tens of MB per second; the tool refuses to start
 * without room, so a full drive is better said here than discovered mid-investigation.
 */
export function checkTrace(store: SettingsStore, label: string, free: (dir: string) => number | undefined = freeBytes): CheckResult | null {
  if (readSetting(store, settingByPath('trace.enabled')!) !== true) return null;
  if (!isWindows) {
    return { severity: 'warn', message: `${label}: trace.enabled is true, but ETW capture runs only on the Windows D365FO VM — trace_d365fo will refuse`, fix: `set trace.enabled to false in ${store.configPath}` };
  }
  const dir = readSetting(store, settingByPath('trace.outputDir')!);
  if (typeof dir !== 'string' || !dir.trim()) {
    return { severity: 'ok', message: `${label}: tracing enabled — no trace.outputDir; the first capture proposes a drive with space and remembers it. Needs Administrators or Performance Log Users.` };
  }
  const bytes = free(dir);
  const gb = bytes === undefined ? undefined : Math.round(bytes / 2 ** 30 * 10) / 10;
  // What start requires for the longest capture the setup allows, so "ok" here means start will not refuse.
  const limit = (path: string, fallback: number) => Number(readSetting(store, settingByPath(path)!) ?? fallback) || fallback;
  const neededMB = requiredFreeMB(sizeLimitMB(limit('trace.maxSeconds', 120), limit('trace.maxSizeMB', 4096)));
  if (bytes === undefined || bytes / 2 ** 20 < neededMB) {
    const neededGB = Math.ceil(neededMB / 1024 * 10) / 10;
    return { severity: 'warn', message: `${label}: trace.outputDir ${dir} has ${gb === undefined ? 'no readable volume' : `${gb} GB free`} — a capture at the configured limits needs about ${neededGB} GB`, fix: 'point trace.outputDir at a drive with space: d365fo-mcp config trace' };
  }
  return { severity: 'ok', message: `${label}: tracing enabled — captures in ${dir} (${gb} GB free). Needs Administrators or Performance Log Users.` };
}

/**
 * Whether this copy is the latest published release.
 *
 * Never a hard failure: an old copy still works, and a VM with no route to the
 * registry must not fail its health check over it.
 */
async function checkReleaseFreshness(): Promise<CheckResult> {
  const status = await checkRelease();
  if (status.latest === null) {
    return { severity: 'info', message: `d365fo-mcp ${status.current} — npm registry unreachable, cannot check for a newer release` };
  }
  if (status.behind) {
    return {
      severity: 'warn',
      message: `d365fo-mcp ${status.current} — ${status.latest} is available`,
      fix: installMode === 'npm' ? 'npm install -g d365fo-mcp@latest' : 'd365fo-mcp update',
    };
  }
  return { severity: 'ok', message: `d365fo-mcp ${status.current} (latest)` };
}

async function probeHealth(port: number, label: string): Promise<CheckResult> {
  try {
    const res = await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await res.json()) as { status?: string; symbols?: number };
    if (res.ok) {
      return { severity: 'ok', message: `${label}: running on port ${port} (${body.symbols?.toLocaleString('en-US') ?? '?'} symbols)` };
    }
    return { severity: 'info', message: `${label}: starting on port ${port} (${body.status ?? res.status})` };
  } catch {
    return { severity: 'info', message: `${label}: not running on port ${port} (fine unless you expect an HTTP server)` };
  }
}

/**
 * A traditional VM with no cross-reference database configured. Its XPP config
 * does not exist, so nothing else names DYNAMICSXREFDB, and find_references
 * silently answers from a name-based search that misses metadata references
 * (relations, form data sources, fields using an EDT). Null when configured.
 */
export function checkXrefConfigured(store: SettingsStore): CheckResult | null {
  // Same precedence the server applies: the real environment (an .mcp.json
  // `env` block) outranks the config file.
  const name = (
    process.env.D365FO_XREF_DB_NAME?.trim()
    || String(readSetting(store, settingByPath('bridge.xrefDbName')!) ?? '').trim()
  );
  if (name) return null;
  return {
    severity: 'info',
    message: 'Cross-reference database not configured — find_references uses a name-based search instead of DYNAMICSXREFDB',
    fix: xrefSetupAdvice(s => s),
  };
}

/**
 * The custom models named in the settings (CUSTOM_MODELS and D365FO_MODEL_NAME), wildcard
 * patterns left out. The packages a model lives in are not known here, so a model whose
 * package has another name is matched by its own name only.
 */
export function configuredCustomModels(store: SettingsStore): string[] {
  const raw = process.env.CUSTOM_MODELS?.trim() || readSetting(store, settingByPath('environment.customModels')!);
  const list = Array.isArray(raw) ? raw.map(String) : String(raw ?? '').split(',');
  const model = process.env.D365FO_MODEL_NAME?.trim() || String(readSetting(store, settingByPath('workspace.modelName')!) ?? '');
  return [...new Set([...list, model].map(m => m.trim()).filter(m => m && !m.includes('*')))];
}

/**
 * The xref SQLite file (D365FO_XREF_SQLITE_PATH), opened the way the server opens
 * it: read-only, validated, then closed. Null when none is configured.
 */
export function checkXrefSqlite(store: SettingsStore): CheckResult | null {
  // Same precedence as the server: the real environment (an .mcp.json `env` block) first.
  const file = process.env.D365FO_XREF_SQLITE_PATH?.trim() || readPath(store, settingByPath('index.xrefSqlitePath')!, '');
  if (!file) return null;
  const provider = new SqliteXrefProvider(file, () => { /* the check reports it */ });
  try {
    const st = provider.status();
    if (st.state === 'ok') {
      const missing = compareCoverage(provider.moduleNames(), configuredCustomModels(store));
      if (missing.length > 0) {
        return {
          severity: 'warn',
          message:
            `Cross-reference SQLite file has no references for the custom model(s) ${missing.join(', ')} ` +
            `(${st.modules} modules, exported ${st.exportedAt ?? '(unknown)'}, ${file}); where-used answers leave them out. ` +
            'Matched by model name: ignore this for a model whose package has another name',
          fix: 'export the cross-reference database of this environment again, after a build with cross-references of those models',
        };
      }
      return {
        severity: 'ok',
        message:
          `Cross-reference SQLite file: exported ${st.exportedAt ?? '(unknown)'}, ${st.modules} modules, ` +
          `totals ${xrefSqliteCounting(st)} (${file})`,
      };
    }
    return {
      severity: 'warn',
      message: `Cross-reference SQLite file not usable — ${st.reason} (${file}); find_references falls back to a name-based search`,
      fix: 'point D365FO_XREF_SQLITE_PATH (index.xrefSqlitePath) at a complete DYNAMICSXREFDB export with meta.schema 1, or unset it',
    };
  } finally {
    provider.close();
  }
}

/**
 * A built bridge, judged against the sources it was compiled from (#1115). An
 * update can leave an old binary in place while it moves the bridge sources,
 * and parts of the adapter tolerate an older bridge without a word — so a
 * bridge that merely exists is not enough to call healthy.
 */
export function checkBuiltBridge(
  exePath: string,
  freshness: Exclude<BridgeFreshness, 'missing'>,
  buildCommand: string,
): CheckResult {
  // The running server holds the exe open, and the build cannot replace it.
  const fix = `stop the MCP server (VS Code / Visual Studio), then: ${buildCommand}`;
  switch (freshness) {
    case 'current':
      return { severity: 'ok', message: `C# bridge built from the current sources (${exePath})` };
    case 'stale':
      return {
        severity: 'warn',
        message: `C# bridge built from older sources (${exePath}) — the server runs this version's code against the old bridge`,
        fix,
      };
    case 'unstamped':
      return {
        severity: 'info',
        message: `C# bridge built (${exePath}), but before builds recorded their sources — whether it matches this version is unknown`,
        fix,
      };
  }
}

export async function doctorCommand(): Promise<void> {
  p.intro('d365fo-mcp doctor');
  let failures = 0;
  const emit = (r: CheckResult) => {
    if (r.severity === 'fail') failures++;
    report(r);
  };

  // Release freshness — advisory, and silent about a registry it cannot reach.
  emit(await checkReleaseFreshness());

  // Runtime
  const nodeMajor = parseInt(process.versions.node.split('.')[0], 10);
  emit(nodeMajor >= REQUIRED_NODE_MAJOR
    ? { severity: 'ok', message: `Node.js ${process.versions.node}` }
    : { severity: 'fail', message: `Node.js ${process.versions.node} — ${REQUIRED_NODE_MAJOR}.x required (package.json engines)`, fix: 'install Node 24 LTS' });

  // Install + build. A global npm install resolves its dependencies from the
  // parent node_modules, so a package-local one neither exists nor means
  // anything there — only a git checkout is worth checking.
  if (installMode === 'git') {
    emit(fs.existsSync(resolve(repoRoot, 'node_modules'))
      ? { severity: 'ok', message: 'Dependencies installed (node_modules)' }
      : { severity: 'fail', message: 'node_modules missing', fix: 'npm install' });
  }
  // Core module, so this holds in both layouts and needs no dependencies present.
  emit(await checkSqliteEngine());
  emit(fs.existsSync(paths.distEntry)
    ? { severity: 'ok', message: 'Server built (dist/index.js)' }
    : { severity: 'fail', message: 'dist/index.js missing — server not built', fix: 'npm run build' });

  // Where this installation keeps its state — the first thing to check when
  // the wizard's answers appear to have vanished after an update.
  emit({ severity: 'info', message: `Installed from ${installMode}; data directory: ${dataRoot()}` });

  // Configuration
  const root = rootTarget();
  emit(checkConfig(root, 'Root'));
  for (const r of legacyEnvChecks(root, 'Root')) emit(r);
  for (const r of checkPackagesRoot(root.store, 'Root')) emit(r);
  for (const r of checkPathSetting(root.store, 'Root', 'environment.customPackagesPath')) emit(r);
  for (const r of checkPathSetting(root.store, 'Root', 'environment.microsoftPackagesPath')) emit(r);
  for (const r of checkAdditionalRoots(root.store, 'Root')) emit(r);
  const rootSql = checkSqlSwitch(root.store, 'Root');
  if (rootSql) emit(rootSql);

  // Database (root)
  emit(checkDb(root.store, paths.defaultDb, 'Root'));
  const rootTrace = checkTrace(root.store, 'Root');
  if (rootTrace) emit(rootTrace);

  // Which source resolves the workspace, and the prefix that follows from it —
  // both were previously only inferable from a tool error (#833).
  const detection = await checkWorkspaceDetection(root.store, 'Workspace');
  for (const r of detection.checks) emit(r);
  const configuredPrefix = String(readSetting(root.store, settingByPath('naming.prefix')!) ?? '').trim();
  const names = detection.modelName
    ? await modelObjectNames(readPath(root.store, settingByPath('index.dbPath')!, paths.defaultDb), detection.modelName)
    : [];
  // Same precedence the server applies: the real environment outranks the
  // config file (loadEnv), and the CLI never projects one onto the other.
  const prefixSource = (
    process.env.EXTENSION_PREFIX_SOURCE
    ?? String(readSetting(root.store, settingByPath('naming.prefixSource')!) ?? '')
  ).trim().toLowerCase();
  for (const r of checkPrefixResolution(
    configuredPrefix, detection.modelName, names, 'Naming', prefixSource === 'config', prefixSource === 'none',
    prefixSource === 'as-given',
  )) emit(r);

  // C# bridge: the only write path; Windows-only.
  if (isWindows) {
    const freshness = bridgeFreshness();
    if (freshness !== 'missing') {
      emit(checkBuiltBridge(paths.bridgeExe, freshness, bridgeBuildCommand(bridgeBinPath())));
    } else if (await commandExists('dotnet')) {
      // Absolute path: outside a checkout the user is nowhere near the bridge,
      // and a relative `cd bridge\...` would just fail.
      emit({ severity: 'warn', message: 'C# bridge not built — server runs read-only', fix: bridgeBuildCommand(bridgeBinPath()) });
    } else {
      // Naming the real prerequisite beats printing a build command that
      // cannot run. Only checked when the bridge is missing — a built bridge
      // needs no SDK, and asking would be noise on every healthy install.
      emit({ severity: 'warn', message: 'C# bridge not built and no .NET SDK to build it — server runs read-only', fix: 'install the .NET SDK from https://dotnet.microsoft.com/download, then: d365fo-mcp setup' });
    }
    const dir = xppConfigDir();
    const configs = listXppConfigs();
    if (dir && fs.existsSync(dir)) {
      emit({ severity: 'ok', message: `UDE: ${configs.length} XPP config(s) in ${dir}` });
      const { findPowerPlatformToolsDirs } = await import('../../tools/sdlc/udeDeploy.js');
      emit(checkPowerPlatformTools(await findPowerPlatformToolsDirs()));
    } else {
      emit({ severity: 'info', message: 'No UDE XPPConfig directory — traditional VM or UDE tools not installed' });
      // Only UDE's XPP config names the cross-reference database; a traditional
      // VM has to configure it, or find_references never uses it.
      const xref = checkXrefConfigured(root.store);
      if (xref) emit(xref);
    }
  } else {
    emit({ severity: 'info', message: `C# bridge skipped (Windows-only) — platform is ${process.platform}` });
  }
  const xrefSqlite = checkXrefSqlite(root.store);
  if (xrefSqlite) emit(xrefSqlite);

  // Instances
  const instances = listInstances();
  if (instances.length > 0) {
    p.log.step(`Instances (${instances.length})`);
    for (const inst of instances) {
      const target = instanceTarget(inst);
      emit(checkConfig(target, `Instance '${inst.name}'`));
      for (const r of layoutChecks(inst)) emit(r);
      for (const r of legacyEnvChecks(target, `Instance '${inst.name}'`)) emit(r);
      for (const r of checkPackagesRoot(target.store, `Instance '${inst.name}'`)) emit(r);
      for (const r of checkPathSetting(target.store, `Instance '${inst.name}'`, 'environment.customPackagesPath')) emit(r);
      for (const r of checkPathSetting(target.store, `Instance '${inst.name}'`, 'environment.microsoftPackagesPath')) emit(r);
      for (const r of checkAdditionalRoots(target.store, `Instance '${inst.name}'`)) emit(r);
      const instanceSql = checkSqlSwitch(target.store, `Instance '${inst.name}'`);
      if (instanceSql) emit(instanceSql);
      emit(checkDb(target.store, resolve(inst.dir, 'data', 'xpp-metadata.db'), `Instance '${inst.name}'`));
      const instanceTrace = checkTrace(target.store, `Instance '${inst.name}'`);
      if (instanceTrace) emit(instanceTrace);
      if (isWindows && isXppConfigStale(target.store)) {
        emit({
          severity: 'warn',
          message: `Instance '${inst.name}': XPP_CONFIG_NAME no longer resolves — UDE upgraded since configuration`,
          fix: `d365fo-mcp instance upgrade ${inst.name}`,
        });
      }
    }
  }

  // Live servers
  const configuredPort = readSetting(root.store, settingByPath('server.port')!);
  const rootPort = typeof configuredPort === 'number' ? configuredPort : 8080;
  emit(await probeHealth(rootPort, 'Server'));
  for (const inst of instances) {
    if (inst.port !== null) emit(await probeHealth(inst.port, `Instance '${inst.name}'`));
  }

  if (failures > 0) {
    p.outro(`${failures} problem(s) found — apply the fixes above and re-run.`);
    process.exitCode = 1;
  } else {
    p.outro('No blocking problems found.');
  }
}
