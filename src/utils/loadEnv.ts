/**
 * Configuration loader: structured JSON config first, legacy .env as fallback.
 *
 * `npm run setup` writes config/d365fo-mcp.json (+ config/secrets.json); this
 * module projects it onto process.env so every consumer keeps reading plain
 * environment variables. Precedence, highest first:
 *
 *   1. the real environment — shell, .mcp.json env{} block, Azure App Settings
 *   2. a .env named explicitly via ENV_FILE (an instance or eval profile the
 *      caller picked on purpose)
 *   3. config/d365fo-mcp.json + config/secrets.json
 *   4. the ambient repo-root .env (pre-wizard installations keep working)
 *   5. the built-in defaults for path settings, resolved against the
 *      installation directory (see defaultPathEnv)
 *
 * Multiple instances run from one source folder by pointing each at its own
 * config or .env file:
 *
 *   D365FO_CONFIG=instances/alpha/d365fo-mcp.json node dist/index.js
 *   ENV_FILE=.env.alpha  npm run build-database
 *
 * Relative paths in DB_PATH, LABELS_DB_PATH, METADATA_PATH, and BP_CATALOG_PATH
 * are resolved relative to the config (or .env) file's directory, so instance
 * files can use portable paths like ./data/xpp-metadata.db that survive folder
 * renames.
 */

import dotenv from 'dotenv';
import { existsSync, statSync } from 'fs';
import { dirname, isAbsolute, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { defaultPathEnv, resolveConfigFiles, toEnvRecord, type UnreadableConfigFile } from '../config/configFile.js';
import { encodingOption, envFileProblem, mixedEncodingProblem, readTextSync } from './textFile.js';

/** Env vars whose relative paths should resolve from the .env file directory. */
const PATH_VARS = ['DB_PATH', 'LABELS_DB_PATH', 'METADATA_PATH', 'BP_CATALOG_PATH'] as const;

/**
 * The settings that decide whether a write may cross into another model. They
 * are the one part of the configuration a user has to be able to change while
 * the server is running: the cross-model guard refuses the write and tells them
 * to authorise it here, and "restart the server first" is not an answer anyone
 * takes mid-task. See reloadWritePolicy().
 */
const WRITE_POLICY_VARS = [
  'D365FO_ALLOW_CROSS_MODEL_WRITE',
  'D365FO_CROSS_MODEL_WRITE_MODELS',
  'D365FO_WORKSPACE_MODELS',
  'D365FO_WORKSPACE_EXCLUDE_MODELS',
] as const;

/**
 * The .env loadEnv() read, and which write-policy keys came from the real
 * environment (those keep outranking the file, exactly as at boot). Null until
 * loadEnv() has run — reloadWritePolicy() is then a no-op, which is what tests
 * and non-server callers want.
 */
let writePolicySource: {
  envPath: string;
  pinned: Set<string>;
  /** Directory the config file is resolved from (resolveConfigFiles). */
  envDir: string;
  /** The JSON config file loadEnv() read, or would read once it exists. */
  configPath: string;
  /** True when the .env outranks the JSON config (ENV_FILE without D365FO_CONFIG). */
  envFileWins: boolean;
} | null = null;

let configurationFileRead: boolean | null = null;

/**
 * Whether loadEnv() read any configuration file — the JSON config or a .env.
 * False means the server runs on the real environment alone, which for a stdio
 * server nobody configured is the first-run state (see
 * src/server/firstRunHint.ts). Null before loadEnv() has run.
 */
export function configurationFileFound(): boolean | null {
  return configurationFileRead;
}

/**
 * The files the write policy (workspace models, cross-model consent) is read
 * from, for messages that tell the user where to change it. Null before
 * loadEnv() has run.
 *
 * The JSON config comes first: it is the file `setup` writes, it sits next to
 * D365FO_CONFIG when one is given, and a package update leaves it alone, where
 * the .env of an npm installation lives inside the package folder (#1332).
 */
export function writePolicyFiles(): { configPath: string; envPath: string } | null {
  const src = writePolicySource;
  return src ? { configPath: src.configPath, envPath: src.envPath } : null;
}

/** Config files the last loadEnv() could not read. See unreadableConfigFiles(). */
let unreadableConfig: UnreadableConfigFile[] = [];

/**
 * The config files the last loadEnv() found but could not use: unparseable
 * JSON, or a D365FO_CONFIG naming a missing file. The server starts anyway and
 * only logs them. The index scripts must not: they run on defaults, and the
 * defaults wipe the metadata folder and the database (src/bootstrapIndexEnv.ts).
 */
export function unreadableConfigFiles(): readonly UnreadableConfigFile[] {
  return unreadableConfig;
}

/** mtime of the file as of the last read, so an unchanged file costs one stat. */
let writePolicyStamp = '';

/** The .env loadEnv() read and the keys the real environment owned at boot. */
let loadedEnv: { envPath: string; fromRealEnv: Set<string> } | null = null;

/**
 * Where a setting of this running server can be persisted, or null before
 * loadEnv() has run (tests, scripts). `ownedByRealEnv(key)` is true for a key
 * the shell / .mcp.json env block set: the file cannot change what the next
 * start sees for it, so a writer has to say so instead of reporting it saved.
 */
export function loadedEnvFile(): { envPath: string; ownedByRealEnv(key: string): boolean } | null {
  const src = loadedEnv;
  return src ? { envPath: src.envPath, ownedByRealEnv: key => src.fromRealEnv.has(key) } : null;
}

/**
 * Re-read ONLY the write policy — the workspace models and the cross-model
 * consent — from the files loadEnv() used: the .env and the JSON config.
 *
 * The guard consults this before every decision, so a user who edits either file
 * to authorise a write sees it take effect on the next attempt instead of having
 * to restart the server and lose the session. It has no tool that writes these
 * files (the one exception: creating a model adds that NEW model's name, see
 * utils/envListSetting.ts), so they stay the user's.
 *
 * The JSON config used not to be read here at all, which left the .env the only
 * place for this — and the .env of an npm installation sits in the package
 * folder, which every update replaces (#1332). Precedence is the boot order
 * (see the top of this file): the real environment, then whichever of the two
 * files outranks the other.
 *
 * Nothing else is re-read. This is a policy refresh, not a configuration reload;
 * re-projecting paths or credentials under a running index is a different and
 * much riskier thing.
 */
export function reloadWritePolicy(): void {
  const src = writePolicySource;
  if (!src) return;

  const stamp = `${mtimeOf(src.envPath)}|${mtimeOf(src.configPath)}`;
  if (stamp === writePolicyStamp) return;

  // Some of its lines cannot be read: keep the current policy instead of dropping what they set.
  if (mixedEncodingProblem(src.envPath)) return;

  let fromEnvFile: Record<string, string> = {};
  try { fromEnvFile = dotenv.parse(readTextSync(src.envPath)); } catch { /* no file, no policy */ }

  const files = resolveConfigFiles(src.envDir);
  // A config file caught half-saved does not parse. Keep the current policy and
  // try again on the next call, rather than dropping it until the next save.
  if (files.config === null && existsSync(files.configPath)) return;
  writePolicyStamp = stamp;
  const fromConfig = toEnvRecord(files);

  for (const key of WRITE_POLICY_VARS) {
    if (src.pinned.has(key)) continue;   // real environment still wins
    const value = src.envFileWins ? fromEnvFile[key] ?? fromConfig[key] : fromConfig[key] ?? fromEnvFile[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

/**
 * Where the custom-models list may be edited while the server runs: the .env
 * and the JSON config loadEnv() read, and which of the two outranks the other
 * (see the precedence list at the top of this file). Null until loadEnv() has
 * run, and null when the real environment owns CUSTOM_MODELS — that value keeps
 * outranking both files, exactly as at boot.
 */
let customModelsSource: { envPath: string; envDir: string; configPath: string; envFileWins: boolean } | null = null;

/** mtimes of both files as of the last read, so unchanged files cost two stats. */
let customModelsStamp = '';

function mtimeOf(file: string): string {
  try { return String(statSync(file).mtimeMs); } catch { return '-'; }
}

/**
 * Re-read ONLY the custom-models list from the files loadEnv() used.
 *
 * A developer who adds a model (a new test model, say) to the list used to see
 * it treated as a Microsoft standard, read-only model until the server was
 * restarted, because the list was projected onto process.env once at boot. The
 * model classifier now calls this, so the edit applies to the next tool call,
 * and a model taken off the list stops being custom again.
 *
 * Same rules as reloadWritePolicy(): gated on the files' mtime, a value the
 * real environment owns is never touched, and nothing else is re-read. It does
 * not index anything — a newly listed model that is not in the symbol index yet
 * still needs update_symbol_index(model=…).
 */
export function reloadCustomModels(): void {
  const src = customModelsSource;
  if (!src) return;

  const stamp = `${mtimeOf(src.envPath)}|${mtimeOf(src.configPath)}`;
  if (stamp === customModelsStamp) return;
  customModelsStamp = stamp;

  if (mixedEncodingProblem(src.envPath)) return; // as in reloadWritePolicy()

  let fromEnvFile: string | undefined;
  try { fromEnvFile = dotenv.parse(readTextSync(src.envPath)).CUSTOM_MODELS; } catch { /* no file */ }

  const files = resolveConfigFiles(src.envDir);
  // A config file caught half-saved does not parse. Keep the current list
  // rather than dropping every model until the next save.
  if (files.config === null && existsSync(files.configPath)) return;
  const fromConfig = toEnvRecord(files).CUSTOM_MODELS;

  const value = src.envFileWins ? fromEnvFile ?? fromConfig : fromConfig ?? fromEnvFile;
  if (value === undefined) delete process.env.CUSTOM_MODELS;
  else process.env.CUSTOM_MODELS = value;
}

/**
 * The installation directory a module should read its configuration from.
 *
 * Callers sit at different depths: the server is `dist/index.js` and the index
 * scripts are `scripts/*.ts` in a checkout, all one level down — but their
 * bundled counterparts are `dist/scripts/*.js`, two levels down. Assuming one
 * level, as this used to, made a bundle look for `dist/config/` and silently
 * fall through to every default: the wrong packages path, and worse, the
 * default DB_PATH, so a standalone run would write beside the real index
 * instead of the configured one.
 *
 * The search starts one level up, so any caller that resolved correctly before
 * still matches on the first try and nothing about its behaviour changes. Only
 * a caller that finds nothing keeps climbing, and only for two more levels —
 * enough for `dist/scripts`, and short enough that a machine with no
 * configuration at all cannot wander into an unrelated directory above the
 * installation.
 */
function installRootFrom(callerDir: string): string {
  let dir = resolve(callerDir, '..');
  for (let up = 0; up < 3; up++) {
    const hasConfig = existsSync(join(dir, 'config', 'd365fo-mcp.json'))
      || existsSync(join(dir, 'd365fo-mcp.json'))
      || existsSync(join(dir, '.env'));
    if (hasConfig) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Nothing found: keep the historical answer, so the caller ends up reporting
  // a missing file at the path it always looked at.
  return resolve(callerDir, '..');
}

/**
 * Load environment variables from a .env file.
 *
 * @param callerImportMetaUrl - pass `import.meta.url` from the calling module
 *   so the default .env path resolves relative to the repo root regardless of
 *   the process working directory.
 */
export function loadEnv(callerImportMetaUrl: string): void {
  const callerDir = dirname(fileURLToPath(callerImportMetaUrl));

  const envPath = process.env.ENV_FILE
    ? resolve(process.env.ENV_FILE)
    : resolve(installRootFrom(callerDir), '.env');

  // Everything already present is a real environment variable (shell, .mcp.json
  // env{} block, App Settings) and outranks both files below.
  const fromRealEnv = new Set(Object.keys(process.env));

  loadedEnv = { envPath, fromRealEnv };

  // quiet: true suppresses dotenv v17's stdout logging, which would otherwise
  // corrupt the MCP JSON-RPC channel in stdio mode (writes to process.stdout
  // before the MCP stdio redirects are set up).
  const result = dotenv.config({ path: envPath, quiet: true, ...encodingOption(envPath) });
  let envFileRead = !result.error;
  let envFile = envPath;
  if (result.error && !process.env.ENV_FILE) {
    envFile = resolve(process.cwd(), '.env');
    // Only fall back to process.cwd() when ENV_FILE wasn't explicitly set;
    // an explicit-but-missing file should surface as an error, not fall back silently.
    envFileRead = !dotenv.config({ quiet: true, ...encodingOption(envFile) }).error;
  }

  // Resolve relative paths in key variables relative to the .env file's
  // directory, not process.cwd(). This makes instance .env files portable.
  const envDir = dirname(envPath);
  for (const key of PATH_VARS) {
    const val = process.env[key];
    if (val && !isAbsolute(val)) {
      process.env[key] = resolve(envDir, val);
    }
  }

  // The structured config wins over an ambient .env — the wizard writes it, so a
  // stale .env left over from a manual installation must not silently override
  // the answers the user just gave. Two things still outrank it: the real
  // environment, and a .env the caller asked for by name (ENV_FILE=.env.eval
  // picks that file deliberately, and no D365FO_CONFIG was given to go with it).
  const pinnedByEnvFile = process.env.ENV_FILE && !process.env.D365FO_CONFIG
    ? new Set(Object.keys(result.parsed ?? {}))
    : new Set<string>();

  const files = resolveConfigFiles(envDir);
  unreadableConfig = files.unreadable;
  const envProblem = envFileRead ? envFileProblem(envFile) : null;
  if (envProblem) {
    process.stderr.write(`[config] ${envFile}: ${envProblem}\n`);
    unreadableConfig.push({ file: envFile, error: envProblem });
  }
  configurationFileRead = envFileRead || files.config !== null;

  // Remember where the write policy may be edited while the server runs, and
  // which of its keys the real environment owns. See reloadWritePolicy().
  writePolicySource = {
    envPath,
    pinned: new Set(WRITE_POLICY_VARS.filter(k => fromRealEnv.has(k))),
    envDir,
    configPath: files.configPath,
    envFileWins: Boolean(process.env.ENV_FILE && !process.env.D365FO_CONFIG),
  };
  writePolicyStamp = `${mtimeOf(envPath)}|${mtimeOf(files.configPath)}`;

  // Remember where the custom-models list may be edited while the server runs.
  // See reloadCustomModels(). When dotenv fell back to the working directory's
  // .env above, that is the file to watch.
  customModelsSource = fromRealEnv.has('CUSTOM_MODELS') ? null : {
    envPath: envFile,
    envDir,
    configPath: files.configPath,
    // Same rule as pinnedByEnvFile, kept as a rule rather than a snapshot so a
    // line added to that .env later ranks the way it would after a restart.
    envFileWins: Boolean(process.env.ENV_FILE && !process.env.D365FO_CONFIG),
  };
  customModelsStamp = customModelsSource
    ? `${mtimeOf(customModelsSource.envPath)}|${mtimeOf(customModelsSource.configPath)}`
    : '';

  // SQL must not borrow another installation's database when an explicit config
  // selects a different instance. Deliberate shell/ENV_FILE overrides still
  // apply; only the other installation's ambient fallback is dropped.
  if (!process.env.ENV_FILE && resolve(files.baseDir) !== resolve(envDir)) {
    for (const key of Object.keys(process.env).filter(key => key.startsWith('D365FO_SQL_'))) {
      if (!fromRealEnv.has(key)) delete process.env[key];
    }
  }
  for (const [key, value] of Object.entries(toEnvRecord(files))) {
    if (!fromRealEnv.has(key) && !pinnedByEnvFile.has(key)) process.env[key] = value;
  }

  // Lowest precedence of all: the defaults for the path settings nobody writes
  // out, anchored to the installation directory rather than process.cwd(). See
  // defaultPathEnv — without this the index of an npm install is built beside
  // the package instead of in the directory chosen during setup.
  for (const [key, value] of Object.entries(defaultPathEnv(files.baseDir))) {
    if (!process.env[key]) process.env[key] = value;
  }

  // Bridge the public D365FO_-prefixed setting name to the internal
  // DEV_ENVIRONMENT_TYPE that consumers read. Prefixed wins when both are set;
  // a lone plain entry is tolerated for backward compatibility.
  if (process.env.D365FO_DEV_ENVIRONMENT_TYPE) {
    process.env.DEV_ENVIRONMENT_TYPE = process.env.D365FO_DEV_ENVIRONMENT_TYPE;
  }
}
