// Deletes an AxLabelFile: XML descriptors + .label.txt resources + .rnrproj entries + index rows.
import { argumentProblem } from './zodRefusal.js';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { promises as fs } from 'fs';
import * as path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { getConfigManager } from '../../utils/configManager.js';
import { defaultPackagesRoot } from '../../utils/packagesRoot.js';
import { PackageResolver } from '../../utils/packageResolver.js';
import { readOnlyWriteRefusal } from '../../utils/metadataRoots.js';
import { crossModelWriteRefusal, standDownNotice } from '../../utils/crossModelWriteGuard.js';
import { resolveAnchorModel } from './writeAnchorGuard.js';
import { ProjectFileManager, ProjectFileFinder } from '../../workspace/projectFile.js';
import { isStandardModel } from '../../utils/modelClassifier.js';
import { assertWritePathAllowed } from '../../utils/pathContainment.js';
import { extractModelNameFromProject } from '../../utils/workspaceDetector.js';
import { forgetCreatedArtifact } from '../../workspace/createdArtifactLedger.js';
import { labelDescriptorLanguage } from '../../workspace/projectMembership.js';
import { removeCompilerMetadataFor } from '../sdlc/compilerMetadataPrune.js';
import { bridgeRefreshProvider } from '../../bridge/index.js';
import { resolveProjectForModel } from '../../workspace/workspaceModels.js';

const DeleteLabelFileArgsSchema = z.object({
  labelFileId: z.string().min(1).describe('Label file ID to delete (e.g. ContosoExt).'),
  model: z.string().min(1).describe('Model name that owns the label file.'),
  packageName: z.string().optional(),
  packagePath: z.string().optional(),
  projectPath: z.string().optional().describe('Path to the .rnrproj file. Auto-detected if omitted.'),
  solutionPath: z.string().optional().describe('Path to the .sln directory. Used as fallback for projectPath.'),
  removeFromProject: z.boolean().optional().default(true).describe('Remove entries from VS project (default: true).'),
  updateIndex: z.boolean().optional().default(true).describe('Remove labels from MCP index (default: true).'),
  dryRun: z.boolean().optional().default(false).describe('Preview what would be deleted without writing anything.'),
  force: z.boolean().optional().default(false).describe(
    'Delete the label file even when .label.txt files still contain label entries. ' +
    'Without force, the operation is refused if any labels remain — delete them first with labels(action="delete").',
  ),
});

const UTF8_BOM = '﻿';

/** Count label entries in .label.txt content (lines of the form LabelId=text). */
function countLabelsInTxt(content: string): number {
  const stripped = content.startsWith(UTF8_BOM) ? content.slice(1) : content;
  let count = 0;
  for (const line of stripped.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')) {
    if (!line || line.startsWith(' ;') || line.startsWith('\t;')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) {
      const id = line.substring(0, eq).trim();
      if (id && !/\s/.test(id)) count++;
    }
  }
  return count;
}

export async function deleteLabelFileTool(request: CallToolRequest, context: XppServerContext) {
  try {
    const raw = { ...(request.params.arguments ?? {}) } as Record<string, unknown>;
    const args = DeleteLabelFileArgsSchema.parse(raw);
    const { labelFileId, model, dryRun, force, updateIndex, removeFromProject } = args;

    // These three are joined into the paths that get deleted.
    const unsafe = [labelFileId, model, args.packageName ?? ''].find(v => /[\\/]|\.\./.test(v));
    if (unsafe !== undefined) {
      return {
        content: [{ type: 'text', text: `❌ "${unsafe}" is not a label file, model or package name — nothing was deleted.` }],
        isError: true,
      };
    }
    if (isStandardModel(model)) {
      return {
        content: [{
          type: 'text',
          text: `⛔ Refusing to delete label file "${labelFileId}" — "${model}" is a standard Microsoft model.`,
        }],
        isError: true,
      };
    }

    const configManager = getConfigManager();
    const envType = await configManager.getDevEnvironmentType();

    let resolvedPackagePath: string;
    let resolvedPackageName: string;
    if (args.packageName) {
      resolvedPackageName = args.packageName;
      if (envType === 'ude') {
        const customPath = await configManager.getCustomPackagesPath();
        resolvedPackagePath = args.packagePath || customPath || configManager.getPackagePath() || defaultPackagesRoot();
      } else {
        resolvedPackagePath = args.packagePath || configManager.getPackagePath() || defaultPackagesRoot();
      }
    } else if (envType === 'ude') {
      const customPath = await configManager.getCustomPackagesPath();
      const msPath = await configManager.getMicrosoftPackagesPath();
      const roots = [customPath, msPath].filter(Boolean) as string[];
      resolvedPackagePath = args.packagePath || customPath || defaultPackagesRoot();
      const resolved = await new PackageResolver(roots).resolve(model);
      resolvedPackageName = resolved?.packageName || model;
      if (resolved?.rootPath) resolvedPackagePath = resolved.rootPath;
    } else {
      resolvedPackagePath = args.packagePath || configManager.getPackagePath() || defaultPackagesRoot();
      resolvedPackageName = model;
    }

    const readOnlyRefusal = await readOnlyWriteRefusal(
      path.join(resolvedPackagePath, resolvedPackageName, model), model, args.packagePath);
    if (readOnlyRefusal) {
      return { content: [{ type: 'text', text: `⛔ Label file not deleted: ${readOnlyRefusal}\nNothing was written.` }], isError: true };
    }

    const crossModelCheck = {
      objectName: labelFileId,
      objectType: 'label-file',
      owningModel: model,
      owningPackage: resolvedPackageName,
      activeModel: await resolveAnchorModel(configManager),
      toolSwitchedModel: configManager.getToolProjectSwitch()?.forcedModel ?? null,
      action: 'delete' as const,
      dryRun,
    };
    const crossModelRefusal = crossModelWriteRefusal(crossModelCheck);
    if (crossModelRefusal) return { content: [{ type: 'text', text: crossModelRefusal }], isError: true };
    const crossModelNotice = standDownNotice(crossModelCheck);

    const modelDir = path.join(resolvedPackagePath, resolvedPackageName, model);
    const axLabelFileDir = path.join(modelDir, 'AxLabelFile');
    const labelResourcesDir = path.join(axLabelFileDir, 'LabelResources');

    // Every deletion below stays inside this folder, so one check on it covers them all.
    const containment = await assertWritePathAllowed(
      path.join(axLabelFileDir, `${labelFileId}_en-US.xml`),
      model,
      { extraRoots: args.packagePath ? [args.packagePath] : undefined },
    );
    if (!containment.ok) {
      return {
        content: [{ type: 'text', text: `❌ Refusing to delete label file "${labelFileId}": ${containment.reason}` }],
        isError: true,
      };
    }

    // --- Discover XML descriptors ---
    // Named {labelFileId}_{lang}.xml. A prefix match is not enough: `Foo` is a prefix of the
    // descriptors of a separate label file `Foo_Bar`, whose labels the guard below never counts.
    const xmlFiles: { lang: string; filePath: string }[] = [];
    try {
      const entries = await fs.readdir(axLabelFileDir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isFile()) continue;
        const lang = labelDescriptorLanguage(e.name, labelFileId);
        if (lang) xmlFiles.push({ lang, filePath: path.join(axLabelFileDir, e.name) });
      }
    } catch {
      // AxLabelFile dir missing — treat as not found below
    }

    // --- Discover .label.txt resource files ---
    const txtFiles: { lang: string; filePath: string; labelCount: number }[] = [];
    try {
      const langDirs = await fs.readdir(labelResourcesDir);
      for (const lang of langDirs) {
        const suffix = `.${lang}.label.txt`;
        const fileName = `${labelFileId}${suffix}`;
        const filePath = path.join(labelResourcesDir, lang, fileName);
        // Try case-insensitive match on-disk
        let resolvedPath = filePath;
        try {
          const names = await fs.readdir(path.join(labelResourcesDir, lang));
          const hit = names.find(n => n.toLowerCase() === fileName.toLowerCase());
          if (hit) resolvedPath = path.join(labelResourcesDir, lang, hit);
          else continue; // This language has no .label.txt for this labelFileId
        } catch { continue; }

        let labelCount: number;
        try {
          const content = await fs.readFile(resolvedPath, 'utf-8');
          labelCount = countLabelsInTxt(content);
        } catch (err: any) {
          if (err.code === 'ENOENT') continue;
          // Unreadable file (EACCES, etc.) — treat as non-empty so the safety guard fires
          // rather than silently skipping and leaving an orphaned .label.txt after the XML is deleted.
          labelCount = Infinity;
        }
        txtFiles.push({ lang, filePath: resolvedPath, labelCount });
      }
    } catch {
      // LabelResources dir missing
    }

    if (xmlFiles.length === 0 && txtFiles.length === 0) {
      return {
        content: [{
          type: 'text',
          text:
            `❌ Label file "${labelFileId}" not found in model "${model}".\n` +
            `Expected descriptors at: ${axLabelFileDir}\\${labelFileId}_*.xml\n` +
            `Check that labelFileId and model are correct.`,
        }],
        isError: true,
      };
    }

    // --- Safety check: refuse if any labels remain and force is not set ---
    const totalLabels = txtFiles.reduce((s, f) => s + f.labelCount, 0);
    if (totalLabels > 0 && !force) {
      const readableCount = txtFiles.reduce((s, f) => s + (f.labelCount === Infinity ? 0 : f.labelCount), 0);
      const unreadableCount = txtFiles.filter(f => f.labelCount === Infinity).length;
      const headline =
        readableCount > 0 && unreadableCount > 0
          ? `it still contains ${readableCount} label(s) and ${unreadableCount} resource file(s) are unreadable`
          : unreadableCount > 0
            ? `${unreadableCount} resource file(s) are unreadable (could not verify they are empty)`
            : `it still contains ${readableCount} label(s)`;
      const breakdown = txtFiles
        .filter(f => f.labelCount > 0)
        .map(f => `  • [${f.lang}] ${path.basename(f.filePath)} — ${f.labelCount === Infinity ? 'unreadable (could not check)' : `${f.labelCount} label(s)`}`)
        .join('\n');
      return {
        content: [{
          type: 'text',
          text:
            `⛔ Refusing to delete label file "${labelFileId}" — ${headline}:\n\n` +
            `${breakdown}\n\n` +
            `Delete all entries first with labels(action="delete", ...) for each label, ` +
            `or pass force=true to delete the file and discard all remaining entries.`,
        }],
        isError: true,
      };
    }

    // --- Collect all VS project paths to clean (every project that builds the model) ---
    // An explicit projectPath is added to the set, not a replacement for it: a project left
    // out keeps includes of files that no longer exist, and then it does not load.
    let projectPaths: string[] = [];
    if (removeFromProject) {
      const pinned = (await configManager.getProjectPath()) ?? null; // also triggers the D365FO_SOLUTIONS_PATH scan
      projectPaths = [...configManager.getProjectsForModel(model)];
      // The pinned project may lie outside the solutions tree, or build another model.
      if (pinned) {
        const pinnedModel = await extractModelNameFromProject(pinned).catch(() => null);
        if (!pinnedModel || pinnedModel.toLowerCase() === model.toLowerCase()) projectPaths.unshift(pinned);
      }
      if (args.projectPath) projectPaths.unshift(args.projectPath);
      projectPaths = [...new Map(projectPaths.map(p => [path.resolve(p).toLowerCase(), p])).values()];

      // Fallback chain if neither the scan nor a given path produced anything.
      if (projectPaths.length === 0) {
        const slnPath = args.solutionPath ?? (await configManager.getSolutionPath()) ?? null;
        if (slnPath) {
          const found = (await ProjectFileFinder.findProjectInSolution(slnPath, model)) ?? null;
          if (found) projectPaths = [found];
        }
        if (projectPaths.length === 0) {
          const resolved = await resolveProjectForModel(model, null, configManager);
          if (resolved?.projectPath) projectPaths = [resolved.projectPath];
        }
      }
    }

    if (dryRun) {
      const lines: string[] = [];
      lines.push(`🔍 DRY RUN — no files will be modified`);
      lines.push('');
      lines.push(`📄 XML descriptor(s) to delete (${xmlFiles.length}):`);
      for (const f of xmlFiles) lines.push(`   ○ ${f.filePath}`);
      if (xmlFiles.length === 0) lines.push('   (none found)');
      lines.push('');
      lines.push(`📄 .label.txt resource file(s) to delete (${txtFiles.length}):`);
      for (const f of txtFiles) lines.push(`   ○ ${f.filePath}${f.labelCount > 0 ? ` — ⚠️ ${f.labelCount === Infinity ? 'unreadable' : `${f.labelCount} label(s) will be lost`}` : ''}`);
      if (txtFiles.length === 0) lines.push('   (none found)');
      if (projectPaths.length > 0) {
        lines.push('');
        lines.push(`📂 VS project entries would be removed from (${projectPaths.length} project(s)):`);
        for (const p of projectPaths) lines.push(`   ○ ${p}`);
      } else if (removeFromProject) {
        lines.push('');
        lines.push(`⚠️  No VS projects resolved — project entries would not be removed.`);
      }
      lines.push('');
      lines.push(`💡 Remove dryRun=true to apply the delete.`);
      return { content: [{ type: 'text', text: lines.join('\n') }] };
    }

    // --- Remove from all VS projects ---
    const projectNote: string[] = [];
    if (removeFromProject) {
      if (projectPaths.length > 0) {
        const mgr = new ProjectFileManager();
        let notFoundCount = 0;
        for (const proj of projectPaths) {
          try {
            const removed = await mgr.removeLabelFromProject(proj, labelFileId);
            if (removed.length > 0) {
              projectNote.push(`✔ Removed from VS project: ${path.basename(proj)} (${removed.join(', ')})`);
            } else {
              notFoundCount++;
            }
          } catch (err: any) {
            projectNote.push(`⚠️  Could not update VS project ${path.basename(proj)}: ${err.message}`);
          }
        }
        if (notFoundCount > 0) {
          projectNote.push(`ℹ️  Not referenced in ${notFoundCount} other project(s).`);
        }
      } else {
        projectNote.push(`⚠️  No VS projects resolved — project entries not removed (pass projectPath to fix this).`);
      }
    }

    // --- Delete files from disk ---
    const deletedXml: string[] = [];
    const failedXml: string[] = [];
    for (const f of xmlFiles) {
      try {
        await fs.rm(f.filePath, { force: true });
        deletedXml.push(f.filePath);
        forgetCreatedArtifact(f.filePath);
        // The compiler-metadata copy would keep the label file in the package manifests.
        await removeCompilerMetadataFor(f.filePath);
      } catch (err: any) {
        failedXml.push(`${f.filePath}: ${err.message}`);
      }
    }

    const deletedTxt: string[] = [];
    const failedTxt: string[] = [];
    for (const f of txtFiles) {
      try {
        await fs.rm(f.filePath, { force: true });
        deletedTxt.push(f.filePath);
        forgetCreatedArtifact(f.filePath);
        if (updateIndex) {
          try { context.symbolIndex.removeLabelsByFile(f.filePath); } catch { /* read-only index */ }
        }
      } catch (err: any) {
        failedTxt.push(`${f.filePath}: ${err.message}`);
      }
    }

    try { await bridgeRefreshProvider(context.bridge); } catch { /* bridge not available */ }

    const anyFailed = failedXml.length > 0 || failedTxt.length > 0;

    const lines: string[] = [];
    lines.push(anyFailed
      ? `⚠️  Label file "${labelFileId}" partially deleted — some files could not be removed.`
      : `✅ Label file "${labelFileId}" deleted from model "${model}".`);
    lines.push('');

    lines.push(`📄 XML descriptor(s) deleted (${deletedXml.length}/${xmlFiles.length}):`);
    for (const p of deletedXml) lines.push(`   ✔ ${p}`);
    if (failedXml.length > 0) {
      lines.push('   ❌ Failed:');
      for (const e of failedXml) lines.push(`      ${e}`);
    }
    if (xmlFiles.length === 0) lines.push('   (none found)');

    lines.push('');
    lines.push(`📄 .label.txt resource file(s) deleted (${deletedTxt.length}/${txtFiles.length}):`);
    for (const f of txtFiles.filter(f => deletedTxt.includes(f.filePath))) {
      lines.push(`   ✔ ${f.filePath}${f.labelCount > 0 ? ` (${f.labelCount === Infinity ? 'contents discarded' : `${f.labelCount} label(s) discarded`})` : ''}`);
    }
    if (failedTxt.length > 0) {
      lines.push('   ❌ Failed:');
      for (const e of failedTxt) lines.push(`      ${e}`);
    }
    if (txtFiles.length === 0) lines.push('   (none found)');

    if (projectNote.length > 0) {
      lines.push('');
      for (const n of projectNote) lines.push(n);
    }

    if (!anyFailed) {
      lines.push('');
      lines.push(`💡 Rebuild your D365FO project to verify no compile errors.`);
    } else {
      lines.push('');
      lines.push(`💡 Fix the errors above and retry — the delete is safe to repeat on partially deleted files.`);
    }
    if (crossModelNotice) lines.push(crossModelNotice.trim());

    return { content: [{ type: 'text', text: lines.join('\n') }], ...(anyFailed ? { isError: true } : {}) };
  } catch (err: any) {
    return {
      content: [{ type: 'text', text: `Error deleting label file: ${argumentProblem(err)}` }],
      isError: true,
    };
  }
}
