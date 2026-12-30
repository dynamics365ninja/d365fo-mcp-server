/**
 * Database Builder Script
 * Builds SQLite database from extracted metadata
 */

// Load configuration onto process.env — MUST stay the first import (see src/bootstrapIndexEnv.ts).
import '../src/bootstrapIndexEnv.js';
import * as fsSync from 'fs';
import * as path from 'path';
import { XppSymbolIndex } from '../src/metadata/symbolIndex.js';
import { loadExtractedSystemEnums } from '../src/metadata/systemEnums.js';


import { isCustomModel, isStandardModel, getCustomModels } from '../src/utils/modelClassifier.js';
import { readExtractedCustomModels } from '../src/utils/extractManifest.js';
import { indexAllLabels } from '../src/metadata/labelParser.js';
import { labelFilterForRoot, metadataScanPlan, packageClaims } from '../src/utils/metadataRoots.js';
import { XppConfigProvider, type XppEnvironmentConfig } from '../src/utils/xppConfigProvider.js';
import { defaultPackagesRoot } from '../src/utils/packagesRoot.js';
import { crossCheckPatternCatalog, formatCrossCheckReport } from '../src/knowledge/formPatterns/crossCheck.js';
import { box, kv, sectionTitle, statusLine, spread, c, log, shortPath, supportsUnicode, sanitize } from '../src/utils/terminalUi.js';

// Sanitise emoji/fancy punctuation at the stream level on legacy Windows consoles
// (cp852/cp1250) so output stays readable instead of turning into mojibake.
// No-op on terminals that render Unicode (Windows Terminal, VS Code, *nix).
if (!supportsUnicode) {
  const wrapWrite = (stream: NodeJS.WriteStream) => {
    const orig = stream.write.bind(stream) as (...a: any[]) => boolean;
    (stream as any).write = (chunk: any, ...rest: any[]): boolean =>
      typeof chunk === 'string' ? orig(sanitize(chunk), ...rest) : orig(chunk, ...rest);
  };
  wrapWrite(process.stdout);
  wrapWrite(process.stderr);
}

const INPUT_PATH = process.env.METADATA_PATH || './extracted-metadata';
const OUTPUT_DB = process.env.DB_PATH || './data/xpp-metadata.db';
const OUTPUT_LABELS_DB = process.env.LABELS_DB_PATH || './data/xpp-metadata-labels.db';
const EXTRACT_MODE = process.env.EXTRACT_MODE || 'all';
const CUSTOM_MODELS = getCustomModels();
const FORCE_VACUUM = process.env.VACUUM === 'true';
// Labels are indexed from PackagesLocalDirectory directly (not from extracted-metadata)
const PACKAGES_PATH = process.env.D365FO_PACKAGE_PATH || process.env.PACKAGES_PATH || defaultPackagesRoot();
const INCLUDE_LABELS = process.env.INCLUDE_LABELS !== 'false'; // default: true
// Two-phase CI build: Phase 1 indexes symbols only (SKIP_FTS=true), Phase 2 runs build-fts
const SKIP_FTS = process.env.SKIP_FTS === 'true';
// Resume interrupted build: skip already-indexed models (progress tracked in _build_progress table)
const RESUME = process.env.RESUME === 'true';

/** True when `<root>/<Model>/AxLabelFile` exists for any model (the layout extract-binary-models writes). */
function hasModelLabelFiles(root: string): boolean {
  try {
    return fsSync.readdirSync(root, { withFileTypes: true })
      .some(e => (e.isDirectory() || e.isSymbolicLink()) && fsSync.existsSync(path.join(root, e.name, 'AxLabelFile')));
  } catch {
    return false;
  }
}

async function buildDatabase() {
  const W = 56;
  console.log('');
  for (const line of box([
    spread(c.bold('D365 F&O Database Build'), c.dim(`mode=${EXTRACT_MODE}`), W),
    c.gray('Metadata JSON -> SQLite'),
  ], W)) {
    console.log(line);
  }
  console.log('');
  console.log(kv('Input', shortPath(INPUT_PATH)));
  console.log(kv('Output', shortPath(OUTPUT_DB)));
  console.log(kv('Labels DB', shortPath(OUTPUT_LABELS_DB)));
  console.log(kv('VACUUM', EXTRACT_MODE === 'all' || FORCE_VACUUM ? c.green('enabled') : c.dim('disabled (incremental build)')));
  console.log('');

  // Create symbol index with separate labels database.
  //
  // backgroundIndexBuilds: false — this script takes locking_mode = EXCLUSIVE a few
  // lines below, and an index worker holds a second write connection to the same
  // file, which EXCLUSIVE cannot coexist with (the setup run died on that lock).
  // The worker exists to keep the server's event loop free; a one-shot CLI has no
  // event loop to protect, so inline is strictly better here.
  //
  // deferFilePathIndexes: true — building them now would make every row of the bulk
  // load maintain two more B-trees, and on a full rebuild clear() throws the result
  // away regardless. They are created after the load instead (see below).
  const symbolIndex = new XppSymbolIndex(OUTPUT_DB, OUTPUT_LABELS_DB, {
    backgroundIndexBuilds: false,
    deferFilePathIndexes: true,
  });

  // The extract phase is the only place that knows which models are non-Microsoft on UDE
  // (path rule under the custom root; CUSTOM_MODELS is empty there by design). Read the
  // manifest unconditionally — not just when scoping a `custom` rebuild — so the
  // property-stats miners never mine our own or an ISV's objects as "standard platform".
  const extractManifestCustomModels = readExtractedCustomModels(INPUT_PATH);
  if (extractManifestCustomModels !== undefined) {
    symbolIndex.setNonMicrosoftModels(extractManifestCustomModels);
    console.log(kv('Non-MS models', extractManifestCustomModels.length > 0
      ? c.dim(`${extractManifestCustomModels.length} from extract manifest (excluded from property stats)`)
      : c.dim('none recorded by extract manifest')));
  }

  // Optimize for bulk loading: use MEMORY journal during build
  log.step('Setting bulk load optimizations (MEMORY journal)...');
  // Close read-pool connections first: SQLite cannot grant locking_mode = EXCLUSIVE
  // while any other connection (even read-only, even in-process) holds a shared lock.
  // The pool is only needed for concurrent production reads, not for build scripts.
  symbolIndex.closeReadPool();
  symbolIndex.db.pragma('journal_mode = MEMORY'); // Fastest for bulk inserts
  symbolIndex.db.pragma('synchronous = OFF');     // Maximum speed (safe for build process)
  symbolIndex.db.pragma('locking_mode = EXCLUSIVE'); // No concurrent access needed during build
  
  // Same optimizations for labels database
  symbolIndex.labelsDb.pragma('journal_mode = MEMORY');
  symbolIndex.labelsDb.pragma('synchronous = OFF');
  symbolIndex.labelsDb.pragma('locking_mode = EXCLUSIVE');

  // Determine which models to rebuild based on EXTRACT_MODE
  let modelsToRebuild: string[] = [];
  
  // Determine if VACUUM should run:
  // - Always for full rebuild (EXTRACT_MODE=all)
  // - For incremental builds only if explicitly requested (VACUUM=true)
  const shouldVacuum = EXTRACT_MODE === 'all' || FORCE_VACUUM;
  
  if (RESUME) {
    // Resume mode: skip clearing, continue from progress checkpoint
    const done = symbolIndex.getIndexedModels();
    log.info(`Resume mode: ${done.size} model(s) already indexed, continuing from checkpoint`);
  } else if (EXTRACT_MODE === 'all') {
    // Clear entire database for full rebuild
    log.step('Clearing entire database for full rebuild...');
    symbolIndex.clear();
    symbolIndex.clearProgressTracking();
  } else if (EXTRACT_MODE === 'custom') {
    // Clear only custom models
    const allModels = fsSync.readdirSync(INPUT_PATH, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => e.name);

    // When CUSTOM_MODELS is empty, bridge the classification from extract-metadata's manifest.
    // `undefined` = no manifest (legacy/blob-download flow); an array (even empty) = the extract
    // run's authoritative custom set. Read above so we can tell those two apart.
    const manifestCustomModels = CUSTOM_MODELS.length > 0 ? undefined : extractManifestCustomModels;

    if (CUSTOM_MODELS.length > 0) {
      // Expand patterns (e.g., "My*" → ["MyModel", "MyFinanceCore", ...])
      const expandedModels: string[] = [];
      for (const pattern of CUSTOM_MODELS) {
        if (pattern.includes('*')) {
          // Wildcard pattern - match against all models
          const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$', 'i');
          const matched = allModels.filter(m => regex.test(m));
          expandedModels.push(...matched);
        } else {
          // Exact model name
          if (allModels.includes(pattern)) {
            expandedModels.push(pattern);
          }
        }
      }

      modelsToRebuild = [...new Set(expandedModels)]; // Remove duplicates
      log.step(`Clearing symbols for models: ${CUSTOM_MODELS.join(', ')}`);
      if (modelsToRebuild.length !== CUSTOM_MODELS.length) {
        log.detail(`Expanded to ${modelsToRebuild.length} models: ${modelsToRebuild.slice(0, 5).join(', ')}${modelsToRebuild.length > 5 ? '...' : ''}`);
      }
      symbolIndex.clearModels(modelsToRebuild, shouldVacuum);
    } else if (manifestCustomModels !== undefined) {
      // No hand-maintained CUSTOM_MODELS — use the extract manifest. On UDE, custom models are
      // auto-detected from the ModelStoreFolder at runtime and are invisible to this separate
      // build process; the extract phase already knew which models were custom and recorded them,
      // so we rebuild only the real custom model(s) instead of every model in INPUT_PATH.
      const present = new Set(allModels);
      modelsToRebuild = manifestCustomModels.filter(m => present.has(m));
      log.step(`Scoping custom build to ${modelsToRebuild.length} model(s) from extract manifest`);
      if (modelsToRebuild.length > 0) {
        log.detail(`Models: ${modelsToRebuild.slice(0, 10).join(', ')}${modelsToRebuild.length > 10 ? '...' : ''}`);
      } else {
        log.detail('Extract manifest recorded no custom models — nothing to rebuild');
      }
      const missing = manifestCustomModels.filter(m => !present.has(m));
      if (missing.length > 0) {
        log.detail(`Manifest listed ${missing.length} model(s) not present in metadata dir (skipped): ${missing.slice(0, 5).join(', ')}`);
      }
      symbolIndex.clearModels(modelsToRebuild, shouldVacuum); // no-op when empty
    } else {
      // No CUSTOM_MODELS and no manifest — fall back to treating ALL models in INPUT_PATH as custom.
      // This is correct (if slow) for incremental builds where extract-metadata already filtered
      // INPUT_PATH to custom models (e.g. a blob-downloaded metadata dir), but on UDE it would
      // over-scope to every preserved model — which the manifest branch above now prevents.
      log.step(`No CUSTOM_MODELS or extract manifest found. Treating all ${allModels.length} model(s) in INPUT_PATH as custom`);
      log.detail(`Models to rebuild: ${allModels.slice(0, 10).join(', ')}${allModels.length > 10 ? '...' : ''}`);

      // CRITICAL: Use allModels directly, NOT filtered by isCustomModel()
      // The filtering was already done by extract-metadata when it populated INPUT_PATH
      modelsToRebuild = allModels;
      symbolIndex.clearModels(modelsToRebuild, shouldVacuum);
    }
  } else if (EXTRACT_MODE === 'standard') {
    // Clear only standard models (all except custom)
    const allModels = fsSync.readdirSync(INPUT_PATH, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => e.name);
    modelsToRebuild = allModels.filter(m => isStandardModel(m));
    symbolIndex.clearModels(modelsToRebuild, shouldVacuum);
  }

  // property_stats counts are cumulative, so gating the miners only stops NEW pollution —
  // rows a previous build wrote for a custom/ISV model survive until deleted. The table is
  // tiny (one row per node_type/property/value/model), so re-checking it on every build
  // costs microseconds and needs no reindex.
  const purged = symbolIndex.purgeNonMineableStats();
  if (purged.length > 0) {
    log.info(`Purged property_stats mined from ${purged.length} non-Microsoft model(s): ${purged.slice(0, 10).join(', ')}${purged.length > 10 ? '...' : ''}`);
  }

  // Index the extracted metadata
  console.log('');
  log.step('Indexing metadata...');
  const startTime = Date.now();
  
  if (modelsToRebuild.length > 0) {
    // Index specific models in a SINGLE pass (not one call per model): a per-model loop
    // would repeat the whole end-of-call FTS maintenance N times.
    //
    // FTS strategy: `custom` scopes the build to the custom models — a small fraction of
    // the database (~10K of ~1.2M symbols here) — so the triggers maintain symbols_fts far
    // more cheaply than re-tokenising every row (measured 327s vs 5s of real indexing work
    // on a cold cache). `standard` covers nearly the whole database, where the bulk rebuild
    // still wins.
    const ftsStrategy = EXTRACT_MODE === 'custom' ? 'incremental' : 'rebuild';
    log.detail(`${modelsToRebuild.length} model(s): ${modelsToRebuild.slice(0, 10).join(', ')}${modelsToRebuild.length > 10 ? '...' : ''}`);
    log.detail('Incremental build: standard models in database will be preserved');
    await symbolIndex.indexMetadataDirectory(INPUT_PATH, modelsToRebuild, { ftsStrategy });
  } else if (EXTRACT_MODE === 'all' || RESUME) {
    // Full rebuild (or resume): index every model in the directory in one bulk pass.
    log.detail(`All models from: ${shortPath(INPUT_PATH)}`);
    await symbolIndex.indexMetadataDirectory(INPUT_PATH);
  } else {
    // Incremental mode that resolved to an empty scope (e.g. a custom build whose extract
    // manifest recorded no custom models). Indexing all here would silently reindex the whole
    // database — the opposite of what an incremental build asks for — so skip instead.
    log.warn(`Incremental ${EXTRACT_MODE} build resolved to 0 models in scope — nothing to index`);
  }
  
  // A `custom` build keeps the stored ones: the start-up pass may have read a newer platform than the last extract.
  if (EXTRACT_MODE !== 'custom') {
    try {
      const systemEnums = loadExtractedSystemEnums(symbolIndex.db, INPUT_PATH);
      if (systemEnums !== null) log.detail(`${systemEnums} system enums`);
    } catch (error) {
      log.warn(`Could not load the system enums (non-fatal): ${error instanceof Error ? error.message : error}`);
    }
  }

  console.log('');
  log.step('Indexing complete, collecting statistics...');
  const endTime = Date.now();
  const duration = ((endTime - startTime) / 1000).toFixed(2);

  // Compute usage statistics (usage_frequency, called_by_count)
  // IMPORTANT: This is SLOW (1-2 minutes for 300k+ methods)
  // Only enable explicitly via COMPUTE_STATS=true (not automatic even for full rebuilds)
  const shouldComputeStats = process.env.COMPUTE_STATS === 'true';
  if (shouldComputeStats) {
    symbolIndex.computeUsageStatistics();
  } else {
    log.info('Skipping usage statistics computation (use COMPUTE_STATS=true to enable)');
    log.detail('Statistics provide usage_frequency and called_by_count fields');
  }

  const count = symbolIndex.getSymbolCount();
  console.log('');
  console.log(statusLine('ok', c.green(`Database built in ${duration}s`)));
  console.log(kv('Symbols', c.cyan(count.toLocaleString('en-US'))));

  // Cross-check the curated form pattern catalog against mined pattern usage
  try {
    const crossCheck = crossCheckPatternCatalog(symbolIndex.getReadDb());
    if (crossCheck) {
      console.log('\n' + formatCrossCheckReport(crossCheck));
    } else {
      log.info('Form pattern cross-check skipped - no mined pattern data (re-extract metadata to enable)');
    }
  } catch (e) {
    log.warn(`Form pattern cross-check failed (non-fatal): ${e instanceof Error ? e.message : e}`);
  }

  // ── Label Indexing ─────────────────────────────────────────────────────────
  if (SKIP_FTS) {
    console.log('');
    log.info('Skipping label indexing (SKIP_FTS=true) - will be indexed by build-fts step');
  } else if (INCLUDE_LABELS) {
    // Build list of package root paths to scan for labels.
    // Priority: XPP config auto-detection > PACKAGES_PATH fallback
    let xppConfig: XppEnvironmentConfig | null = null;
    const devEnvType = process.env.DEV_ENVIRONMENT_TYPE || 'auto';
    if (devEnvType !== 'traditional') {
      const xppProvider = new XppConfigProvider();
      const configName = process.env.XPP_CONFIG_NAME || undefined;
      xppConfig = await xppProvider.getActiveConfig(configName);
      if (xppConfig) {
        log.detail(`UDE config: ${xppConfig.configName} v${xppConfig.version}`);
      }
    }
    const scanPlan = metadataScanPlan(xppConfig, PACKAGES_PATH);
    const labelRootPaths = [...scanPlan.roots];

    // Binary ISV models (extract-binary-models) keep their label texts beside their metadata JSON.
    const binaryLabelRoot = path.resolve(INPUT_PATH);
    if (!labelRootPaths.some(p => path.resolve(p) === binaryLabelRoot) && hasModelLabelFiles(binaryLabelRoot)) {
      labelRootPaths.push(binaryLabelRoot);
    }

    // The binary root is not a packages root: its folders are models whose package another
    // root can hold too, so it neither claims a package nor is skipped for one.
    const claimedPackages = packageClaims();
    const claimsFor = (root: string) => path.resolve(root) === binaryLabelRoot ? undefined : claimedPackages;

    console.log('');
    log.step(`Indexing AxLabelFile labels from ${labelRootPaths.length} package root(s):`);
    for (const p of labelRootPaths) {
      log.detail(shortPath(p));
    }

    // Filter out roots that don't exist on disk
    const validRoots = labelRootPaths.filter(p => {
      if (!fsSync.existsSync(p)) {
        log.warn(`PackagesLocalDirectory not found at "${p}" - skipping`);
        return false;
      }
      return true;
    });

    if (validRoots.length === 0) {
      log.warn('No valid package roots found - skipping labels');
      log.detail('Set PACKAGES_PATH env var (or configure XPP_CONFIG_NAME for UDE), or INCLUDE_LABELS=false to suppress this message.');
    } else {
      const labelStart = Date.now();

      // For incremental builds of specific custom models, clear and re-index only those models' labels
      // For full standard rebuild, index all standard model labels (not limited to modelsToRebuild)
      const isIncrementalCustomBuild = modelsToRebuild.length > 0 && EXTRACT_MODE === 'custom';

      let grandTotalLabels = 0;
      let grandTotalModels = 0;

      if (isIncrementalCustomBuild) {
        // Both steps stay O(scope): the labels_fts triggers maintain the index for the
        // cleared and re-inserted rows, instead of two delete-all + re-INSERT passes over
        // every en-US label in the database (485K rows here, 284s on a cold cache).
        symbolIndex.clearLabelsForModels(modelsToRebuild, { ftsStrategy: 'incremental' });
        for (const rootPath of validRoots) {
          const { totalLabels, modelsIndexed } = await indexAllLabels(
            symbolIndex,
            rootPath,
            (modelName) => modelsToRebuild.includes(modelName),
            { ftsStrategy: 'incremental', claimedPackages: claimsFor(rootPath) },
          );
          grandTotalLabels += totalLabels;
          grandTotalModels += modelsIndexed;
        }
      } else {
        // Full rebuild — determine model filter based on EXTRACT_MODE
        let labelModelFilter: ((m: string) => boolean) | undefined;
        if (EXTRACT_MODE === 'custom') {
          labelModelFilter = (m) => isCustomModel(m);
        } else if (EXTRACT_MODE === 'standard') {
          labelModelFilter = (m) => isStandardModel(m);
        }
        // else: no filter — index all models

        // Bulk load with only the UNIQUE index live — see dropLabelSecondaryIndexes().
        // Deferred across ALL roots, not per root, so the CREATE INDEX pass runs once.
        const droppedIndexes = symbolIndex.dropLabelSecondaryIndexes();
        let ftsPending = false;
        let indexMs = 0;
        try {
          for (const rootPath of validRoots) {
            // skipFtsRebuild: the rebuild reads every label row in the database, so
            // running it inside this loop would repeat that whole pass per root.
            const { totalLabels, modelsIndexed, ftsRebuildPending } = await indexAllLabels(
              symbolIndex,
              rootPath,
              labelFilterForRoot(scanPlan, rootPath, EXTRACT_MODE) ?? labelModelFilter,
              { skipFtsRebuild: true, claimedPackages: claimsFor(rootPath) },
            );
            grandTotalLabels += totalLabels;
            grandTotalModels += modelsIndexed;
            ftsPending ||= ftsRebuildPending;
          }
        } finally {
          // finally, not the happy path only: a database left without its label
          // indexes answers every later lookup with a full-table scan, and nothing
          // recreates them until the next successful build.
          indexMs = symbolIndex.createLabelSecondaryIndexes(droppedIndexes);
        }
        log.detail(`Label indexes rebuilt in ${(indexMs / 1000).toFixed(2)}s`);

        if (ftsPending) {
          const ftsStart = Date.now();
          symbolIndex.rebuildLabelsFts();
          log.detail(`Labels FTS rebuilt in ${((Date.now() - ftsStart) / 1000).toFixed(2)}s`);
        }
      }

      const labelDuration = ((Date.now() - labelStart) / 1000).toFixed(2);
      log.ok(`${grandTotalLabels} label entries indexed across ${grandTotalModels} models in ${labelDuration}s`);

      const labelCount = symbolIndex.getLabelCount();
      log.detail(`Total labels in database: ${labelCount}`);
    }
  } else {
    console.log('');
    log.info('Skipping label indexing (INCLUDE_LABELS=false)');
  }

  // Deferred at construction so the bulk load did not have to maintain them.
  // Runs inline on the writer connection, which already holds the EXCLUSIVE lock —
  // no second connection, so nothing to contend with.
  console.log('');
  log.step('Building file_path indexes...');
  const filePathIdxStart = Date.now();
  symbolIndex.ensureDeferredIndexes();
  log.ok(`file_path indexes built in ${((Date.now() - filePathIdxStart) / 1000).toFixed(2)}s`);

  if (SKIP_FTS) {
    console.log('');
    log.info('Skipping WAL conversion (database will be finalized by build-fts step)');
    log.detail('Upload this database as a pipeline artifact, then run: npm run build-fts');
  } else {
    // Convert to WAL mode for production use (better concurrency)
    console.log('');
    log.step('Converting databases to WAL mode for production...');
    symbolIndex.db.pragma('locking_mode = NORMAL');  // Re-enable shared access
    symbolIndex.db.pragma('journal_mode = WAL');     // Enable WAL for runtime
    symbolIndex.db.pragma('synchronous = NORMAL');   // Balance speed/safety
    
    symbolIndex.labelsDb.pragma('locking_mode = NORMAL');
    symbolIndex.labelsDb.pragma('journal_mode = WAL');
    symbolIndex.labelsDb.pragma('synchronous = NORMAL');
    log.ok('Databases converted to WAL mode');

    // ANALYZE + optimize: persist query-planner stats into the DB so the production
    // server can open it with zero warmup cost (skipped when SKIP_FTS=true because
    // build-fts will run these tasks at the end of phase 2).
    //
    // ANALYZE reads the whole database (309s cold for 2 GB + 585 MB here) and an
    // incremental build changes well under 1% of the rows, which does not move the
    // planner's stats — so run it on a full rebuild only, or on demand via ANALYZE=true.
    if (EXTRACT_MODE === 'all' || process.env.ANALYZE === 'true') {
      symbolIndex.runPostBuildTasks();
    } else {
      log.info(`Skipping ANALYZE for incremental ${EXTRACT_MODE} build (use ANALYZE=true to force)`);
      log.detail('Planner statistics from the last full rebuild stay valid');
    }
  }

  // Show breakdown by type
  const breakdown = symbolIndex.getSymbolCountByType();
  console.log('');
  console.log(sectionTitle('Symbol breakdown'));
  console.log('');
  const breakdownLabelWidth = Math.max(...Object.keys(breakdown).map(t => t.length)) + 2;
  for (const [type, typeCount] of Object.entries(breakdown)) {
    console.log(kv(type, c.cyan(Number(typeCount).toLocaleString('en-US')), breakdownLabelWidth));
  }
  console.log('');
}

buildDatabase().catch((error) => {
  log.err(`Fatal error: ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.stack) console.error(error.stack);
  process.exit(1);
});
