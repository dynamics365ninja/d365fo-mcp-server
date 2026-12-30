/**
 * get_workspace_info — the workspace/config/index diagnostic.
 *
 * This was ~320 lines living INSIDE the dispatcher's switch statement, which
 * made toolHandler.ts both the router and the largest single tool
 * implementation in the codebase. Every other tool is a function in its own
 * file; this one now is too, and its dispatcher case is one line like the rest.
 *
 * Behaviour is unchanged — this is a move.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { XppServerContext } from '../../types/context.js';
import * as nodePath from 'path';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { getConfigManager } from '../../utils/configManager.js';
import { additionalMetadataRoots } from '../../utils/additionalMetadataPaths.js';
import { getStdioSessionInfo } from '../../utils/stdioSessionInfo.js';
import { checkIndexStaleness } from '../../utils/indexStaleness.js';
import {
  isCustomModel, getObjectSuffix, getExtensionNamingStyle, getExtensionClassNamingStyle, deriveExtensionInfix,
  unrecognisedNamingStyleSettings, isNoPrefixMode, isAsGivenNamingMode,
} from '../../utils/modelClassifier.js';
import { normalizeModelToken } from '../../utils/modelToken.js';
import {
  classFormatFor, classFormatsActive, describeExtensionNameFormats, elementFormatActive, extensionNameFormatProblems,
  formatClassExtensionName, formatElementExtensionName,
} from '../../utils/extensionNameFormat.js';
import { buildPrefixDiagnostics, modelWritesLandIn } from '../analysis/prefixDiagnostics.js';
import { getLabelPrefix } from '../../utils/labelPrefix.js';
import {
  buildContextSnapshot, renderContextSnapshotSection, renderContextSnapshotCompact,
} from '../../workspace/contextSnapshot.js';
import { selectProject, renderSelectionFailure } from '../../workspace/projectSelector.js';
import { projectDisplayName } from '../../workspace/projectMembership.js';
import { activeCrossModelAllowance } from '../../utils/crossModelWriteGuard.js';
import { isWorkspaceModel, refreshWorkspaceModels, workspaceModels } from '../../workspace/workspaceModels.js';
import { parseModuleReferences } from '../../metadata/modelDescriptor.js';
import { findModelDescriptorPath } from '../../utils/objectFileLookup.js';
import { assertProjectPathAllowed } from '../../utils/pathContainment.js';
import { describeXrefSource, xrefSource } from '../../xref/xrefSource.js';
import { coverageSummary, getXrefCoverage } from '../../xref/xrefCoverage.js';
import { FIRST_RUN_MARKER } from '../../server/firstRunHint.js';

export async function getWorkspaceInfoTool(
  request: CallToolRequest,
  context: XppServerContext,
): Promise<any> {
  // The dispatcher held this in its own scope; the extracted function binds it.
  const configManager = getConfigManager();
  const args = (request as any).params?.arguments || {};

  // changes=true — folded in from the retired `review_workspace_changes` tool.
  // Answered INSTEAD of the configuration dump, not alongside it: the two have
  // no reader in common, and appending a whole `git diff` to every workspace
  // read would be the opposite of what this consolidation is for.
  //
  // The answer opens with the change set in AOT terms (objects added, modified, deleted, and
  // the methods, fields, controls ... that differ). Without `base` that is the uncommitted work
  // and the raw `git diff HEAD` follows. With `base` the comparison is the branch against its
  // merge base with that ref, and the raw diff is left out: on a branch it is too long to read.
  if (args.changes === true || args.changes === 'true' || (typeof args.base === 'string' && args.base.trim())) {
    const { reviewWorkspaceChangesTool, defaultCandidates } = await import('../sdlc/reviewWorkspaceChanges.js');
    const { readChangeSet, renderChangeSetSummary } = await import('../sdlc/changeSetSummary.js');
    const base = typeof args.base === 'string' && args.base.trim() ? args.base.trim() : undefined;
    let summary: string | undefined;
    try {
      const candidates = args.directoryPath ? [args.directoryPath] : await defaultCandidates();
      const cs = await readChangeSet(base ?? 'HEAD', candidates);
      if ('error' in cs) {
        if (base) return { content: [{ type: 'text', text: `❌ changes since "${base}": ${cs.error}` }], isError: true };
      } else if (base || cs.objects.length > 0) {
        summary = await renderChangeSetSummary(cs);
      }
    } catch {
      // The summary is additive to the plain diff; a failure leaves the diff alone.
    }
    if (base) return { content: [{ type: 'text', text: summary ?? `No change since "${base}".` }] };
    const review = await reviewWorkspaceChangesTool({ directoryPath: args.directoryPath }, context);
    if (summary && Array.isArray(review?.content) && review.content[0]?.type === 'text' && !review.isError) {
      review.content[0].text = `${summary}\n\n---\n${review.content[0].text}`;
    }
    return review;
  }

  // deepLink — the URL of a menu item or class runner on the dev environment. Built, never
  // fetched, and answered instead of the configuration like `changes`.
  if (args.deepLink !== undefined) {
    const { deepLinkAnswer } = await import('./deepLink.js');
    const xpp = await configManager.getActiveXppConfig().catch(() => null);
    const answer = await deepLinkAnswer(args.deepLink, {
      defaultCompany: xpp?.defaultCompany,
      hasSymbol: context?.symbolIndex?.getSymbolByName
        ? (name, type) => !!context.symbolIndex.getSymbolByName(name, type)
        : undefined,
      environmentRoot: async () => {
        const { normalizeEnvironmentRoot } = await import('./deepLink.js');
        const cloud = normalizeEnvironmentRoot(xpp?.cloudInstanceUrl);
        if (cloud) return { url: cloud, source: `CloudInstanceURL of XPP config ${xpp!.fullFilename}` };
        const { localAosUrl } = await import('../sdlc/aosWebConfig.js');
        const local = await localAosUrl([
          await configManager.getMicrosoftPackagesPath(), await configManager.getPackagePath(),
        ]);
        return local ? { url: local.url, source: local.source } : null;
      },
    });
    return { content: [{ type: 'text', text: answer.text }], ...(answer.isError ? { isError: true } : {}) };
  }

  // A rejected projectName/projectPath is REPORTED, not returned on its own.
  // This is the first call of every session and the argument is now something the
  // caller is encouraged to pass from context, so a miss is expected traffic — and
  // answering it with nothing but the refusal costs a whole round trip to re-ask
  // the question the tool was already answering. The refusal still sets isError so
  // a miss cannot be mistaken for a switch; the workspace facts just come with it.
  let selectionFailure: string | null = null;

  // projectName: resolve to ONE project. A model name that several projects
  // build is not a selection — see projectSelector.ts for why picking the first
  // of them is the bug this replaced.
  if (args.projectName && !args.projectPath) {
    const allProjects = configManager.getAllDetectedProjects();
    const selection = selectProject(args.projectName as string, allProjects);
    if (selection.kind !== 'resolved') {
      selectionFailure = renderSelectionFailure(selection, allProjects);
    } else if (!selection.project.projectPath) {
      selectionFailure =
        `❌ "${args.projectName}" resolved to model "${selection.project.modelName}", which has no .rnrproj on record — there is nothing to switch to.`;
    } else {
      args.projectPath = selection.project.projectPath;
    }
  }

  // projectPath: force-switch to specific .rnrproj
  let switchWarning: string | null = null;
  if (args.projectPath && !selectionFailure) {
    const forced = await configManager.forceProject(args.projectPath);
    if (!forced) {
      selectionFailure =
        `❌ Could not read model name from: ${args.projectPath}\nMake sure the path points to a valid .rnrproj file.`;
    } else if (forced.projectPath) {
      // The switch stands — reads follow it — but a project a tool call activated is
      // not a solution root, so every create would write its object and then report
      // "failed to add to project". Said once, here, with the setting that fixes it.
      const contained = await assertProjectPathAllowed(forced.projectPath).catch(() => null);
      if (contained && !contained.ok) {
        switchWarning =
          `⚠️ Switched to ${forced.projectPath}, but it is outside the configured solution roots: objects ` +
          `created from now on are still written, but NOT added to this project. ` +
          `To register them, ask the user to set workspace.solutionsPath (D365FO_SOLUTIONS_PATH) to the folder ` +
          `that holds it (e.g. ${nodePath.dirname(nodePath.dirname(forced.projectPath))}).`;
      }
    }
  }

  const {
    modelName, modelSource, isModelSourceAutoDetected,
    projectPath, projectSource, ambiguousProjects,
    packagePath, packageSource,
    customPackagesPath, customPackagesSource,
    projectDetectionPending,
  } = await configManager.getWorkspaceInfoDiagnostics();
  const envType = await configManager.getDevEnvironmentType();
  const frameworkDirectory = await configManager.getMicrosoftPackagesPath();

  // Naming is reported for the model WRITES land in, not the one reads come
  // from — after a project switch those are different models (see
  // buildPrefixDiagnostics and ConfigManager.getWriteAnchorModel).
  const writeModel = modelWritesLandIn(configManager.getWriteAnchorModel() ?? modelName, modelName);
  const {
    lines: prefixLines, verboseLines: prefixVerboseLines, effectivePrefix,
  } = buildPrefixDiagnostics(writeModel, modelName);
  const objectSuffixEnv = process.env.EXTENSION_SUFFIX?.trim() || null;
  const effectiveSuffix = getObjectSuffix();

  const PLACEHOLDER_NAMES = new Set([
    'mymodel', 'mypackage', 'model', 'package', 'modelname', 'packagename',
    'yourmodel', 'yourpackage', 'custommodel', 'custompackage',
    'testmodel', 'testpackage', 'samplemodel', 'samplepackage',
    // Microsoft tutorial/demo models shipped with D365FO — never a valid target model.
    'fleetmanagement', 'fleetmanagementextension',
    'fleetmanagementunittests', 'tutorial',
  ]);
  const isPlaceholder = !modelName || PLACEHOLDER_NAMES.has(modelName.toLowerCase());
  // The "Microsoft standard model" warning only applies to an auto-detected model —
  // an explicitly configured model was named deliberately and shouldn't be second-guessed.
  const isAutoDetectedSource = isModelSourceAutoDetected;
  const isStandardMsModel = modelName
    ? !isCustomModel(modelName) && !isPlaceholder && isAutoDetectedSource
    : false;

  // Effective custom write root: D365FO_CUSTOM_PACKAGES_PATH > D365FO_PACKAGE_PATH (read-only MS root).
  const effectiveWritePath = customPackagesPath ?? packagePath;
  const effectiveWriteSource = customPackagesPath ? customPackagesSource : packageSource;

  // MS framework path shown in diagnostics; omitted for single-root traditional setups.
  const msFrameworkPath = frameworkDirectory ?? (!customPackagesPath ? null : packagePath);

  // get_workspace_info is called at the start of every session, so every
  // line here is paid for on a cold context. The default output carries
  // only what changes what the agent does next — identity, where writes
  // land, the naming it must apply, and anything that is actually wrong.
  // Sources, confirmations and the per-project path table are diagnostics.
  const diagnostics = args.diagnostics === true;

  // "(not detected)" reads as a broken configuration, which is the wrong thing to
  // fix when the model resolved and only the project was left to the caller. Name
  // that state, and name the projects it is between — without them the agent has
  // to spend another call on diagnostics=true just to learn what to pass.
  const projectDisplay = projectPath ?? (ambiguousProjects.length > 1
    ? `(not selected — ${ambiguousProjects.length} projects build this model; pass projectName to pick one)`
    : projectDetectionPending
      // Not a problem to fix: the model is configured, so writes are already
      // targeted; the .rnrproj scan is still running in the background.
      ? '(still detecting — writes do not need it; the model is configured)'
      : '(not detected)');

  // The workspace's OTHER models: a test model, the rest of a solution split into
  // several models. Writes into them are as ordinary as writes into the model
  // above, so the agent has to know them before it writes, not from a refusal
  // (#1332). Said only when there are any — the common one-model workspace pays
  // nothing for it.
  await refreshWorkspaceModels(configManager);
  const otherModels = workspaceModels(configManager.getWriteAnchorModel?.() ?? modelName)
    .filter(m => m.source !== 'anchor');
  const otherModelsLine = otherModels.length > 0
    ? otherModels.map(m => `${m.name} (${m.source === 'solution' ? 'in the solution' : 'workspace.models'})`).join(', ')
    : '';

  // Other teams' repositories: their objects show up in reads, and every write there is refused.
  const readOnlyRoots = additionalMetadataRoots();

  const lines: string[] = diagnostics
    ? [
        `## D365FO Workspace Configuration`,
        ``,
        `Model name      : ${modelName ?? '(not configured)'}  (source: ${modelSource})`,
        ...(otherModelsLine ? [`Also develops   : ${otherModelsLine}`] : []),
        `Custom write path: ${effectiveWritePath ?? '(not configured)'}  (custom metadata, source: ${effectiveWriteSource})`,
        ...readOnlyRoots.map(r => `Read-only root  : ${r}  (environment.additionalMetadataPaths${existsSync(r) ? '' : ' — ⚠️ not found'})`),
        `Framework dir   : ${msFrameworkPath ?? '(not applicable — single-root setup)'}  (Microsoft metadata, read-only)`,
        `Project path    : ${projectDisplay}  (source: ${projectSource})`,
        `Env type        : ${envType}`,
        ``,
        ...prefixVerboseLines,
      ]
    : [
        `## D365FO Workspace`,
        ``,
        `Model       : ${modelName ?? '(not configured)'}  (${modelSource})`,
        ...(otherModelsLine ? [`Also models : ${otherModelsLine} — pass modelName to write there`] : []),
        ...prefixLines,
        `Write path  : ${effectiveWritePath ?? '(not configured)'}`,
        ...(readOnlyRoots.length > 0
          ? [`Read-only   : ${readOnlyRoots.map(r => (existsSync(r) ? r : `${r} (⚠️ not found)`)).join(', ')} — readable, extend from your own model`]
          : []),
        `Project     : ${projectDisplay}`,
        `Env         : ${envType}`,
      ];

  // What the model may SEE. Diagnostics-only on purpose: this block is paid for
  // on a cold context (see the note above the default output), and the agent
  // needs it at the moment it reaches for a type from another model, not at
  // session start. It is the read side of
  // d365fo_file(objectType="model-descriptor", operation="add/remove-module-reference"),
  // and the same parser both of those and build_d365fo_project use — so what is
  // printed here is exactly what xppc will resolve against.
  if (diagnostics && modelName) {
    // The writer's own lookup, so this reads the file add/remove-module-reference
    // write: it also finds a model inside a differently-named package and tries
    // every configured root, where a <root>/<Model>/Descriptor probe would call
    // an ISV model's references UNKNOWN right after a successful add.
    const descriptorRoot = effectiveWritePath ?? packagePath ?? null;
    const found = await findModelDescriptorPath(modelName, descriptorRoot ?? undefined).catch(() => null);
    let refs: string[] | null = null;
    if (found) {
      try {
        refs = parseModuleReferences(await readFile(found.filePath, 'utf-8'));
      } catch { /* unreadable — UNKNOWN, reported below */ }
    }
    lines.push(
      `## Module References (${modelName})`,
      ``,
      ...(found && refs !== null ? [`Descriptor: ${found.filePath}`] : []),
      // null is UNKNOWN, never "references nothing" — the distinction the reader
      // is documented to preserve, and the difference between "add a reference"
      // and "this server is looking in the wrong place".
      refs === null
        ? `⚠️  No readable descriptor for ${modelName} under ${descriptorRoot ?? 'the configured packages roots'} — ` +
          `the reference set is UNKNOWN, not empty.`
        : refs.length === 0
          ? `(none) — this model can see only its own package. Any type from another model is a ` +
            `compile error until its module is referenced.`
          : refs.map(r => `  - ${r}`).join('\n'),
      ``,
      `xppc resolves types against these packages and no others, so a missing entry is a ` +
      `classStr/delegateStr/"type not found" error at COMPILE time, not a code bug. Add one with ` +
      `d365fo_file(action="modify", objectType="model-descriptor", operation="add-module-reference", ` +
      `params: { moduleReference: "<Package>" }) — then run a FULL build.`,
      ``,
    );
  }

  if (diagnostics) {
    lines.push(
      `## Suffix Configuration`,
      ``,
      `EXTENSION_SUFFIX: ${objectSuffixEnv ?? '(not set)'}`,
      `Effective suffix: ${effectiveSuffix || '(none)'}`,
      effectiveSuffix
        ? `✅ EXTENSION_SUFFIX is set — new objects will have suffix "${effectiveSuffix}" appended (e.g. MyTable${effectiveSuffix}).`
        : `ℹ️  EXTENSION_SUFFIX is not set. No suffix will be applied. This is normal — most projects use prefixes only.`,
      ``,
    );
  } else if (effectiveSuffix) {
    lines.push(`Suffix      : "${effectiveSuffix}" appended to new objects (EXTENSION_SUFFIX)`);
  }

  const labelWord = getLabelPrefix();
  if (labelWord) {
    lines.push(
      `Label prefix: "${labelWord}" — start the label of every new security privilege, duty, role and data entity ` +
      `with it (e.g. "${labelWord} Rental journal maintain"), not with the object prefix. Other labels: no prefix.`,
    );
  }

  // Extension naming: prefix is the infix unless EXTENSION_NAMING_STYLE="model-name"
  // (embeds the model name instead, VS default). Tool always normalises the token —
  // pass the BASE object name and let the tool name it.
  const extNamingStyle = getExtensionNamingStyle();
  // Against the WRITE model, for both reasons: these samples are names a
  // write would produce, and passing the model lets the infix come from the
  // extensions that model already has ("…DEMOExtension") instead of being
  // derived from the prefix ("…DemoExtension").
  const extInfix = deriveExtensionInfix(effectivePrefix, writeModel ?? undefined);
  // The samples are names a write would PRODUCE, so they carry the same token the write
  // path embeds — the model name with non-identifier characters removed (#892). The model
  // name itself stays raw everywhere else here: the write path on disk is joined with it.
  const writeModelToken = writeModel ? normalizeModelToken(writeModel) : '';
  // Classes may follow their own style — the sample has to show the name a write
  // would actually produce, which is the whole reason the two are asked separately.
  const extClassNamingStyle = getExtensionClassNamingStyle();
  const styleClassExt = extClassNamingStyle === 'model-name' && writeModelToken
    ? `CustTable_${writeModelToken}_Extension`
    : extClassNamingStyle === 'prefix-leading'
      ? `${extInfix}CustTable_Extension`
      : `CustTable${extInfix}_Extension`;
  const styleElemExt = extNamingStyle === 'model-name' && writeModelToken
    ? `CustTable.${writeModelToken}`
    : `CustTable.${extInfix}Extension`;
  // Configured name formats replace the style's samples for the family they cover.
  // Class formats depend on the extended object's TYPE, so one sample per type.
  const classFormatSample = (type: string, base: string) => {
    const rule = classFormatFor(type);
    return rule.format !== undefined ? formatClassExtensionName(rule.format, base) : `${base}: asks for the name`;
  };
  const classByFormat = classFormatsActive();
  const elementByFormat = elementFormatActive();
  const sampleClassExt = classByFormat
    ? `${classFormatSample('class', 'SalesFormLetter')} (class) · ${classFormatSample('table', 'CustTable')} (table) · ` +
      `${classFormatSample('form', 'CustTable')} (form)`
    : styleClassExt;
  const sampleElemExt = elementByFormat ? formatElementExtensionName('CustTable') : styleElemExt;
  const formatLines = [
    ...describeExtensionNameFormats().map(l => `  • ${l}`),
    ...extensionNameFormatProblems().map(w => `⚠️  ${w}`),
  ];
  const formatAdvice = classByFormat
    ? `  ⚠️  Extension classes: state the TYPE of the extended object — the [ExtensionOf(tableStr|formStr|classStr(…))] ` +
      `in sourceCode, or properties.baseObjectType — the format is chosen by it, never guessed from the name.`
    : null;
  // A misspelled style falls back in silence; say so in both renderings, since the
  // samples right below are then names under a style nobody configured. Not under
  // naming.prefixSource=none, which ignores both settings: "treated as prefix" is untrue there.
  const noPrefix = isNoPrefixMode();
  const styleTypos = noPrefix ? [] : unrecognisedNamingStyleSettings().map(w => `⚠️  ${w}`);
  // naming.prefixSource=as-given applies no token, so the samples above (and the
  // "pass the BASE name" advice) would describe a rename that never happens.
  const asGivenLine =
    `names are kept as given (naming.prefixSource=as-given) — pass the FULL name your instruction file ` +
    `prescribes (e.g. CustTable.<Token>, CustTable_<Token>_Extension); a bare base name is refused, not completed.`;
  if (isAsGivenNamingMode()) {
    // Formats still state the convention under as-given: create refuses a name they would change.
    const asGivenFormats = formatLines.length > 0 ? [`Name formats (a name they would change is refused, not renamed):`, ...formatLines] : [];
    if (diagnostics) lines.push(`## Extension Naming`, ``, asGivenLine, ...asGivenFormats, ``);
    else lines.push(`Extensions  : ${asGivenLine}`, ...asGivenFormats);
  } else if (diagnostics) {
    lines.push(
      `## Extension Naming`,
      ``,
      ...(formatLines.length > 0 ? [`Name formats (replace the style for what they cover):`, ...formatLines] : []),
      noPrefix
        ? `EXTENSION_NAMING_STYLE: model-name (forced by naming.prefixSource=none — there is no prefix to embed)`
        : `EXTENSION_NAMING_STYLE: ${process.env.EXTENSION_NAMING_STYLE?.trim() || '(not set → "prefix")'}`,
      noPrefix
        ? `EXTENSION_CLASS_NAMING_STYLE: model-name (forced by naming.prefixSource=none)`
        : `EXTENSION_CLASS_NAMING_STYLE: ${process.env.EXTENSION_CLASS_NAMING_STYLE?.trim() || `(not set → inherits "${extNamingStyle}")`}`,
      extNamingStyle === 'model-name'
        ? `✅ model-name style — element extension token is the MODEL NAME (Visual Studio default).`
        : `ℹ️  prefix style (default) — element extension token is the EXTENSION_PREFIX infix.`,
      extClassNamingStyle === extNamingStyle
        ? `   Extension classes follow the same style.`
        : `✅ Extension classes follow "${extClassNamingStyle}" instead — set separately.`,
      ...styleTypos,
      `  • Extension class  → ${sampleClassExt}`,
      `  • Element extension → ${sampleElemExt}`,
      ...(formatAdvice ? [formatAdvice] : []),
      `  ⚠️  Pass the BASE object name (e.g. "CustTable") to d365fo_file(action="create") and let the tool apply the token — ` +
        `a name that already carries it right after its base (CustTable${extClassNamingStyle === 'model-name' ? writeModelToken : extInfix}Credit_Extension) is kept, any other placement is normalised to the above.`,
      ``,
    );
  } else {
    // The samples ARE the instruction: the style name and the token rule
    // add nothing once the two produced names are in front of the agent.
    lines.push(
      `Extensions  : ${sampleClassExt} · ${sampleElemExt}  ` +
      `(pass the BASE name to d365fo_file(create) — the tool applies the token)`,
      ...(formatLines.length > 0 ? [`Formats     :`, ...formatLines] : []),
      ...(formatAdvice ? [formatAdvice] : []),
      ...styleTypos,
    );
  }

  const allProjects = configManager.getAllDetectedProjects();
  if (allProjects.length > 1) {
    if (diagnostics) {
      lines.push(``);
      lines.push(`## Available Projects`);
      lines.push(``);
      for (const p of allProjects) {
        const active = p.projectPath === projectPath ? '▶ ' : '  ';
        const stem = p.projectPath ? projectDisplayName(p.projectPath) : '(no .rnrproj)';
        lines.push(`${active}${stem.padEnd(46)} ${p.modelName.padEnd(24)} ${p.projectPath ?? ''}`);
      }
      lines.push(``);
      lines.push(`To switch project: get_workspace_info(projectName="<project file name>") — the name in the first column, not the model.`);
    } else {
      // The active project is already on the `Project :` line above, so this
      // only has to say what else exists and how to reach it.
      //
      // It used to list model names, deduped by model — which turned the
      // fifteen .rnrproj of one model into a single entry called
      // "ContosoFin" and then told the agent to switch by that name. The
      // agent did, landed on whichever of the fifteen came first, and wrote
      // there. The affordance itself was the bug; naming projects costs
      // fewer bytes than naming models did anyway.
      // "besides the active one" counted an active project that may not exist:
      // with none selected the subtraction dropped a real candidate and named a
      // project the agent would then look for and not find.
      const others = allProjects.length - (projectPath ? 1 : 0);
      lines.push(
        `Projects    : ${allProjects.length} in solution` +
        (projectPath
          ? (others > 0 ? ` (${others} besides the active one)` : '')
          : ` (none selected)`) +
        `  — list with diagnostics=true; switch with projectName="<project file name>"`,
      );
      // The names to pass, when the choice is what is blocking. Bounded: this
      // line is paid for at session start, and only the ambiguous case earns it.
      if (!projectPath && ambiguousProjects.length > 1) {
        const shown = ambiguousProjects.slice(0, 5).map(projectDisplayName);
        lines.push(
          `  Build "${modelName}": ${shown.join(' · ')}` +
          (ambiguousProjects.length > 5 ? ` · … and ${ambiguousProjects.length - 5} more` : ''),
        );
      }
    }
  }

  // Index freshness — compare workspace mtimes vs last_indexed_at.
  try {
    const lastIndexedAt = context.symbolIndex.getLastIndexedAt?.() ?? null;
    const modelMetadataDir = effectiveWritePath && modelName
      ? nodePath.join(effectiveWritePath, modelName)
      : null;
    // Non-blocking unless diagnostics asked for the full picture. The freshness
    // check walks up to 5,000 XML files with synchronous statSync calls — see
    // indexStaleness.ts — and this tool is the first call of a session, so it
    // was carrying that walk on the response path. diagnostics=true still
    // computes it on the spot, and the compact line says so when it is pending.
    const staleness = checkIndexStaleness(lastIndexedAt, modelMetadataDir, { blocking: diagnostics });
    lines.push(...(diagnostics ? ['', ...staleness.lines] : staleness.compactLines));
  } catch {
    // Freshness reporting is best-effort — never break get_workspace_info
  }

  // Where find_references gets its cross-references, and for an export how old they
  // are. The compact output shows it only when an xref SQLite file is configured.
  try {
    const xref = describeXrefSource(context);
    if (diagnostics) {
      lines.push('', '## Cross-references', '', `Source   : ${xref.line}`, ...xref.detail);
    } else if (xref.sqlite) {
      lines.push(`Xref        : ${xref.line}`);
    }
  } catch {
    // Best-effort, like the freshness check.
  }

  // Whether the cross-reference database holds the custom models at all (one cached
  // Modules query, xrefCoverage.ts). The compact output shows it only when one is missing.
  try {
    const cov = await getXrefCoverage(xrefSource(context), context.symbolIndex?.getReadDb?.());
    if (diagnostics) {
      lines.push(`Coverage : ${coverageSummary(cov)}`);
    } else if (cov && cov.missing.length > 0) {
      lines.push(`Xref        : ⚠️ ${coverageSummary(cov)}`);
    }
  } catch {
    // Best-effort, like the freshness check.
  }

  // Stdio session info — what the IDE sent during the MCP handshake. Debugging aid only.
  if (diagnostics) {
  const sio = getStdioSessionInfo();
  lines.push(``);
  lines.push(`## Stdio Session Info`);
  lines.push(``);
  if (!sio.initializedAt) {
    lines.push(`_Not in stdio mode (or initialize not yet received)._`);
  } else {
    lines.push(`Client name     : ${sio.clientName    ?? '(not sent)'}`);
    lines.push(`Client version  : ${sio.clientVersion ?? '(not sent)'}`);
    lines.push(`MCP protocol    : ${sio.protocolVersion ?? '(not sent)'}`);
    lines.push(`Roots listChanged cap: ${sio.supportsRootsListChanged ? 'yes ✅' : 'no ❌'}`);
    lines.push(`Initialize at   : ${sio.initializedAt}`);
    lines.push(``);
    if (sio.lastRoots.length === 0) {
      lines.push(`Roots (last roots/list): _none received yet_`);
    } else {
      lines.push(`Roots (last roots/list) @ ${sio.rootsLastAt}:`);
      sio.lastRoots.forEach((u, i) => lines.push(`  [${i}] ${u}`));
    }
    lines.push(``);
    if (sio.rootsListChangedCount === 0) {
      lines.push(`roots/list_changed events: 0 (Visual Studio has NOT changed solution since startup)`);
      if (sio.supportsRootsListChanged) {
        lines.push(`  ℹ️  Client declared roots.listChanged=true — it WILL send this notification`);
        lines.push(`     when you open/switch a solution. Switch now and call get_workspace_info again.`);
      } else {
        lines.push(`  ⚠️  Client did NOT declare roots.listChanged capability — automatic`);
        lines.push(`     solution-switch detection may not be available.`);
      }
    } else {
      lines.push(`roots/list_changed events: ${sio.rootsListChangedCount} ✅`);
      lines.push(`Last change at  : ${sio.rootsListChangedLastAt}`);
      lines.push(`✅ Visual Studio IS sending roots/list_changed — solution switching IS detectable.`);
    }
  }
  }

  // Context Snapshot — recently edited objects + uncommitted X++ changes. Best-effort.
  try {
    // Same trade as the freshness check above: the snapshot's symbol counts are
    // a full index scan on a cold cache, so the default read takes the memoized
    // value or reports that it is still being computed. diagnostics=true waits.
    const snapshot = await buildContextSnapshot(context, { blocking: diagnostics });
    lines.push(...(diagnostics
      ? ['', ...renderContextSnapshotSection(snapshot)]
      : renderContextSnapshotCompact(snapshot)));
  } catch {
    // Snapshot is additive — omit silently on failure.
  }

  // On a UDE: what the environment is doing (operation history), so a stale deploy or a busy
  // environment is not mistaken for a fault. Silent without Dataverse access; never signs in.
  try {
    if ((await configManager.getDevEnvironmentType()) === 'ude') {
      const { udeEnvironmentSection } = await import('../sdlc/udeEnvironmentStatus.js');
      lines.push(...await udeEnvironmentSection(async () => {
        const root = await configManager.getCustomPackagesPath();
        if (!root || !modelName) return undefined;
        const { findModelPackage } = await import('../sdlc/udeDeploy.js');
        const pkg = await findModelPackage(root, modelName);
        return pkg ? nodePath.join(root, pkg) : undefined;
      }));
    }
  } catch {
    // Additive — omit silently.
  }

  // Everything below is a broken/unusual state. It sits last so the facts
  // above stay one uninterrupted block in the normal case, and so the
  // instruction the agent must act on is the last thing it reads.

  // A switch moves which project is ACTIVE — nothing else. Reads never
  // needed it (they span every model regardless) and writes stay anchored
  // to the model the workspace resolved on its own, so switching cannot be
  // used to reach an object the cross-model guard refused. Say both here,
  // before anything is written, so the switch is not mistaken for access.
  const toolSwitch = configManager.getToolProjectSwitch();
  // A switch to another model OF this workspace moves nothing worth warning about:
  // writes into that model are allowed either way (#1332).
  if (toolSwitch && !isWorkspaceModel(toolSwitch.forcedModel)) {
    lines.push(
      ``,
      `## ⚠️  Project switched — writes are NOT switched`,
      ``,
      `"${toolSwitch.forcedModel}" is now the ACTIVE project. This did not change what you ` +
      `can read: get_object_info, search and find_references span every model, switched or ` +
      `not, so a switch is never needed to look at another model's code. Writes stay ` +
      `anchored to "${toolSwitch.anchorModel}" — the model the open workspace targets — and ` +
      `a create/modify into "${toolSwitch.forcedModel}" will be refused.`,
      `Tell the user the model they asked about is owned by "${toolSwitch.forcedModel}" and let ` +
      `THEM decide: extend it from "${toolSwitch.anchorModel}", or have THEM add ` +
      `"${toolSwitch.forcedModel}" to \`workspace.models\` in the server's config file (or its project ` +
      `to the solution) — that applies to the next attempt, no restart.`,
      `That setting is the USER'S to make, in their own editor. Do not write it yourself: editing ` +
      `mcp.json, .env or any other server configuration to widen what you may write is granting ` +
      `yourself the permission this guard exists to withhold, whatever the reason seems to be.`,
    );
  }

  // What is allowed right now, stated without having to attempt a write first.
  const allowance = activeCrossModelAllowance();
  if (allowance) {
    lines.push(
      ``,
      `## ⚠️  Cross-model writes are currently ALLOWED`,
      ``,
      `${allowance}.`,
      `Writes into a model this workspace does not develop will succeed. They land outside this ` +
      `workspace's projects and version control. Check with the user that this setting is wanted ` +
      `before you write into such a model.`,
    );
  }

  // A server nobody has set up has no model by design. The first-run hint in
  // front of this result already tells the user what to do (run setup), so a
  // second, contradicting instruction ("fix modelName in .mcp.json") would only
  // compete with it.
  const notSetUp = !!context.firstRunHint?.includes(FIRST_RUN_MARKER);

  if (notSetUp) {
    // Nothing to add — see notSetUp. Not "configuration looks valid" either.
  } else if (isPlaceholder && !modelName) {
    const rawDetectedModel = await configManager.getRawAutoDetectedModelName();
    lines.push(
      ``,
      `⛔ CONFIGURATION PROBLEM — no model name is configured or detected.`,
      ``,
      `**YOU MUST STOP** and tell the user:`,
      `> The MCP server does not know which D365FO model to work on.`,
      rawDetectedModel
        ? `> ✅ Auto-detected from .rnrproj: **${rawDetectedModel}** — set \`modelName\` to \`"${rawDetectedModel}"\`.`
        : `> ⚠️ No .rnrproj was found — make sure the MCP server is running in the right directory.`,
      `>`,
      `> Please check that:`,
      `> 1. The MCP server is running in the correct workspace directory`,
      `> 2. The server's configuration (d365fo-mcp.json, or the .mcp.json / mcp.json entry) sets modelName`,
      `> 3. The projectPath points to a valid .rnrproj file`,
      `>`,
      `> Do you want to fix the configuration first, or continue with built-in tools (limited functionality)?`,
    );
  } else if (isPlaceholder) {
    const rawDetectedModel = await configManager.getRawAutoDetectedModelName();
    const detectedHint = rawDetectedModel
      ? `> ✅ Auto-detected from .rnrproj: **${rawDetectedModel}**\n` +
        `> Update your .mcp.json: set \`modelName\` to \`"${rawDetectedModel}"\``
      : `> ⚠️ No .rnrproj was found — make sure the MCP server is running in the right directory.`;
    lines.push(
      ``,
      `⛔ CONFIGURATION PROBLEM — model name "${modelName}" is a placeholder, not a real D365FO model.`,
      ``,
      `**YOU MUST STOP** and tell the user:`,
      `> The configured model name "${modelName}" is a placeholder.`,
      detectedHint,
      `>`,
      `> Please check that:`,
      `> 1. The MCP server is running in the correct workspace directory`,
      `> 2. The .mcp.json / mcp.json file has the correct modelName`,
      `> 3. The projectPath points to a valid .rnrproj file`,
      `>`,
      `> Do you want to fix the configuration first, or continue with built-in tools (limited functionality)?`,
    );
  } else if (isStandardMsModel) {
    const customCandidates = allProjects.filter(p => isCustomModel(p.modelName));
    const hint = customCandidates.length > 0
      ? `Available custom models: ${customCandidates.map(p => p.modelName).join(', ')}\n` +
        `Switch with: get_workspace_info(projectName="<model>")`
      : `No custom models found under D365FO_SOLUTIONS_PATH. Check your project configuration.`;
    lines.push(
      ``,
      `⛔ CONFIGURATION PROBLEM — model name "${modelName}" is a Microsoft standard/demo model, not a custom model.`,
      ``,
      `**YOU MUST STOP** and tell the user:`,
      `> The auto-detected model "${modelName}" is a Microsoft standard model.`,
      `> This usually happens when a new VS project was created and the default model`,
      `> in the project wizard ("FleetManagement") was not changed to the correct custom model.`,
      `>`,
      `> How to fix:`,
      `> 1. In Visual Studio, open the .rnrproj file and change <Model>FleetManagement</Model>`,
      `>    to the correct model name (e.g. <Model>ContosoCore</Model>).`,
      `> 2. OR explicitly switch to a known project:`,
      `>    ${hint}`,
      `> 3. OR add the correct modelName to .mcp.json.`,
    );
  } else if (diagnostics && !context.firstRunHint) { // the other hint: a configuration file cannot be read
    lines.push(``, `✅ Configuration looks valid. Proceed with D365FO operations using model "${modelName}".`);
  }

  // The refusal goes FIRST — it is the answer to what the caller asked for, and
  // burying it under the configuration dump is how a rejected switch gets read as
  // a completed one. isError keeps that unambiguous for clients that surface it.
  if (selectionFailure) {
    return {
      content: [{ type: 'text', text: `${selectionFailure}\n\n---\n\n${lines.join('\n')}` }],
      isError: true,
    };
  }

  // First, like a refusal: it qualifies the switch the caller just asked for.
  if (switchWarning) {
    return { content: [{ type: 'text', text: `${switchWarning}\n\n---\n\n${lines.join('\n')}` }] };
  }

  return { content: [{ type: 'text', text: lines.join('\n') }] };
}
