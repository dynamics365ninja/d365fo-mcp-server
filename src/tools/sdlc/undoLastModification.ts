import { readOnlyPathRefusal } from '../../utils/additionalMetadataPaths.js';
import { execFile } from 'child_process';
import util from 'util';
import fs from 'fs';
import { promises as fsp } from 'fs';
import path from 'path';
import type { XppServerContext } from '../../types/context.js';
import { bridgeRefreshProvider } from '../../bridge/index.js';
import { isFileUnderRoot } from '../../utils/pathContainment.js';
import { lookupCreatedArtifact, forgetCreatedArtifact, type CreatedArtifact } from '../../workspace/createdArtifactLedger.js';
import { removeCompilerMetadataFor } from './compilerMetadataPrune.js';
import { tfvcPendingChange, tfvcUndoFile } from './tfvcTool.js';

/** The line an undo appends when it also removed the element's compiler-metadata copy. */
function compilerCopyNote(removed: string | null): string {
  return removed ? '\nAlso removed its compiler-metadata copy: ' + removed : '';
}

const execFileAsync = util.promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    windowsHide: true,
    maxBuffer: 1024 * 1024 * 10,
    // Prevent a hung git from blocking the tool indefinitely.
    timeout: 30_000,
  });
  return stdout.trim();
}

function realpathOrSelf(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p; // not on disk (yet) — the as-given form is all we have
  }
}

/**
 * Containment check for the undo target, using the same lexical-OR-realpath rule the
 * write path applies (utils/pathContainment.isUnder).
 *
 * A D365FO model directory under PackagesLocalDirectory is commonly a symlink to a
 * repo checkout, and `git rev-parse --show-toplevel` answers with the RESOLVED root.
 * A purely lexical path.relative() between the two therefore climbs out of the repo
 * ("..\\..\\…") and undo refused every file reached through the symlink — the write
 * path was fixed for exactly this and undo was left behind.
 *
 * Exported for unit tests.
 */
export function isInsideRepo(repoRoot: string, targetPath: string): boolean {
  return isFileUnderRoot(targetPath, repoRoot);
}

/**
 * Repo-relative path of the undo target. Prefers the lexical form (it preserves the
 * casing/spelling git already knows) and falls back to comparing both sides resolved,
 * which is the form that works when the target was reached through a symlinked
 * package or model directory.
 *
 * Exported for unit tests.
 */
export function toRepoRelative(repoRoot: string, absolutePath: string): string {
  const toPosix = (p: string) => p.split(path.sep).join('/');
  const lexical = path.relative(repoRoot, absolutePath);
  if (lexical && !lexical.startsWith('..') && !path.isAbsolute(lexical)) {
    return toPosix(lexical);
  }
  return toPosix(path.relative(realpathOrSelf(repoRoot), realpathOrSelf(absolutePath)));
}

// This handler has no schema of its own — it is reached through
// d365fo_file(action="undo") (src/server/toolSchemas/d365foFile.ts), and stays
// routable under its old tool name `undo_last_modification` for agents still
// holding it from an earlier session.

export const undoLastModificationTool = async (params: any, context: XppServerContext) => {
  const { filePath } = params;
  try {
    if (!filePath || typeof filePath !== 'string') {
      return {
        content: [{ type: 'text', text: 'Invalid filePath. Provide an absolute file path.' }],
        isError: true,
      };
    }

    const readOnly = readOnlyPathRefusal(filePath);
    if (readOnly) {
      return { content: [{ type: 'text', text: `⛔ Not undone: ${readOnly}` }], isError: true };
    }

    // Use filePath as-is (already absolute); path.resolve() would add a Windows drive letter
    // to POSIX-style paths like /repo/src/a.ts → C:\repo\src\a.ts
    const absolutePath = filePath;
    const cwd = path.posix.dirname(filePath.replace(/\\/g, '/'));

    let repoRoot = '';
    try {
      repoRoot = await git(['rev-parse', '--show-toplevel'], cwd);
    } catch {
      // Not inside a git repository — e.g. the D365FO sandbox
      // K:\AosService\PackagesLocalDirectory. The git-based revert/delete cannot
      // help here. Fall back to the create-artifact ledger: undo may delete a file
      // ONLY when a create tool recorded creating it (genuinely new)
      // in THIS server session. Anything not in the ledger keeps the original
      // "not inside a git repository" error — the non-git path never deletes an
      // arbitrary or pre-existing file.
      // (Corpus: eval/corpus/runs/2026-07-21T__L3-custom-service-basic__a2a4131.json.)
      // A model under TFVC (a local workspace on PackagesLocalDirectory) is not in git either:
      // a file with a pending TFVC change is reverted with tf vc undo, when the tfvc tool is enabled.
      const tfvcResult = await undoViaTfvc(absolutePath, context);
      if (tfvcResult) return tfvcResult;
      const ledgerResult = await undoViaLedger(absolutePath, context);
      if (ledgerResult) return ledgerResult;
      return {
        content: [{ type: 'text', text: 'File is not inside a git repository: ' + absolutePath }],
        isError: true,
      };
    }

    if (!isInsideRepo(repoRoot, absolutePath)) {
      return {
        content: [{ type: 'text', text: 'Refusing operation outside repository root: ' + absolutePath }],
        isError: true,
      };
    }

    const relativePath = toRepoRelative(repoRoot, absolutePath);
    if (!relativePath || relativePath === '.') {
      return {
        content: [{ type: 'text', text: 'Refusing operation on repository root. Provide a file path.' }],
        isError: true,
      };
    }

    // "Tracked" means git has an earlier version to go back to: the file is in HEAD.
    // `ls-files --error-unmatch` also answers yes for a file that is only staged
    // (git add after the create), and `git checkout HEAD -- <path>` then fails with
    // "did not match any file(s) known to git", so undo of a staged create never worked.
    let tracked = false;
    try {
      await git(['cat-file', '-e', 'HEAD:' + relativePath], repoRoot);
      tracked = true;
    } catch {
      tracked = false; // not in HEAD, or no commit yet
    }

    let stagedOnly = false;
    if (!tracked) {
      try {
        await git(['ls-files', '--error-unmatch', '--', relativePath], repoRoot);
        stagedOnly = true;
      } catch {
        stagedOnly = false;
      }
    }

    if (tracked) {
      await git(['checkout', 'HEAD', '--', relativePath], repoRoot);
      await cleanupIndexAfterUndo(context, absolutePath, 'reverted');
      return {
        content: [{ type: 'text', text: 'Successfully reverted tracked file modification: ' + absolutePath + '\nSymbol index updated to reflect the reverted state.' }],
      };
    }

    if (!fs.existsSync(absolutePath)) {
      return {
        content: [{ type: 'text', text: 'File not found and not tracked by git: ' + absolutePath }],
        isError: true,
      };
    }

    const stat = await fsp.stat(absolutePath);
    if (!stat.isFile()) {
      return {
        content: [{ type: 'text', text: 'Refusing to delete non-file path: ' + absolutePath }],
        isError: true,
      };
    }

    let untracked = stagedOnly;
    if (!stagedOnly) try {
      const out = await git(['ls-files', '--others', '--exclude-standard', '--', relativePath], repoRoot);
      untracked = out.split('\n').map(s => s.trim()).includes(relativePath);
    } catch {
      untracked = false;
    }

    if (!untracked) {
      return {
        content: [{ type: 'text', text: 'Refusing to delete file that is not a git-untracked file: ' + absolutePath }],
        isError: true,
      };
    }

    // Untracked is not the same as created by the last write. A repo that commits
    // only at PR time keeps objects from earlier sessions untracked for days, and
    // an undo after a bad MODIFY of one deleted the whole object (git has nothing
    // to restore, and no backup is taken inside a work tree). Delete only what this
    // session created — the rule the non-git path below already applies.
    if (!lookupCreatedArtifact(absolutePath)) {
      return {
        content: [{
          type: 'text',
          text: 'Refusing to delete ' + absolutePath + ': it is not tracked by git, and this session did not ' +
            'create it, so there is no earlier version to revert to. Deleting it would remove the whole object, ' +
            'not the last change. Undo the change with another modify, or remove the object deliberately with ' +
            'd365fo_file(action="delete").',
        }],
        isError: true,
      };
    }

    const createdEntry = lookupCreatedArtifact(absolutePath);
    // A staged create leaves an index entry behind once the file is gone; drop it
    // too, so git status does not show a staged add of a file that no longer exists.
    // --force: a file changed again after `git add` has staged content that differs
    // from both the file and HEAD, and git rm refuses that without it. This session
    // created the file, so there is nothing in the index worth keeping.
    if (stagedOnly) await git(['rm', '--cached', '--force', '--quiet', '--', relativePath], repoRoot);
    fs.unlinkSync(absolutePath);
    // The create registered this file in a .rnrproj; deleting it without that
    // entry leaves a <Content Include> pointing at nothing, which nothing else in
    // the session removes and only VS reports. A model directory under source
    // control takes this path, not the ledger one below.
    const projectNote = await removeFromProjectAndForget(absolutePath);
    const metaNote = compilerCopyNote(await removeCompilerMetadataFor(absolutePath)) + await modelTidyNote(createdEntry) + await companionFileNote(createdEntry) + await skillTidyNote(createdEntry);
    await cleanupIndexAfterUndo(context, absolutePath, 'deleted');
    return {
      content: [{ type: 'text', text: 'Successfully undid file creation (deleted ' + (stagedOnly ? 'staged new file and removed it from the git index' : 'untracked file') + '): ' + absolutePath + projectNote + metaNote + '\nStale index entries cleaned up.' }],
    };
  } catch (error: any) {
    return {
      content: [{ type: 'text', text: 'Error undoing modifications: ' + error.message }],
      isError: true
    };
  }
};

/**
 * TFVC undo path: the file has a pending change in a TFVC workspace (only looked up when the tfvc
 * tool is enabled). An edit or delete goes back to the server version — like git checkout, that
 * drops every uncommitted change in the file. A pending add is un-pended; the file itself is then
 * deleted only if this session created it (the ledger rule), otherwise it stays as a detected add.
 * Returns null when TFVC does not apply, so the caller falls back to the ledger.
 */
async function undoViaTfvc(
  absolutePath: string,
  context: XppServerContext,
): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean } | null> {
  const pending = await tfvcPendingChange(absolutePath);
  if (!pending) return null;
  if (!pending.inScope) {
    // A file this session created is still the ledger's to remove, as without TFVC.
    if (lookupCreatedArtifact(absolutePath)) return null;
    return {
      content: [{ type: 'text', text: 'Refusing to undo ' + absolutePath + ': it has a pending TFVC change, but it is outside the TFVC scope ' +
        '(the active model folder, its descriptor, the active project folder and tfvc.extraPaths). Nothing was changed.' }],
      isError: true,
    };
  }
  const res = await tfvcUndoFile(pending.tf, pending.config, absolutePath);
  if (res.code !== 0) {
    return {
      content: [{ type: 'text', text: 'tf vc undo failed for ' + absolutePath + ' (exit ' + res.code + '):\n' + (res.stdout + '\n' + res.stderr).trim().slice(0, 1500) }],
      isError: true,
    };
  }
  const changes = pending.change.changes.join(' ');
  if (pending.change.changes.some(c => /^add$/i.test(c))) {
    const ledger = await undoViaLedger(absolutePath, context);
    if (ledger) return { ...ledger, content: [{ type: 'text', text: 'Undid the pending TFVC add (tf vc undo). ' + ledger.content[0].text }] };
    return {
      content: [{ type: 'text', text: 'Undid the pending TFVC add of ' + absolutePath + ' (tf vc undo). The file is still on disk, now a detected change outside version control; this session did not create it, so it was not deleted.' }],
    };
  }
  await cleanupIndexAfterUndo(context, absolutePath, fs.existsSync(absolutePath) ? 'reverted' : 'deleted');
  return {
    content: [{ type: 'text', text: 'Reverted ' + absolutePath + ' to its TFVC server version (tf vc undo of pending ' + changes + '). Every uncommitted change in the file is gone.\nSymbol index updated to reflect the reverted state.' }],
  };
}

/**
 * Non-git undo path. Safe by construction: it acts ONLY on a file that a
 * create tool recorded creating (genuinely new) in this session.
 * Returns null when the path is not in the ledger, so the caller can fall back to
 * the original "not inside a git repository" error. Deletes the created file and
 * cleans its .rnrproj entry (when the create recorded a project) plus the index.
 */
async function undoViaLedger(
  absolutePath: string,
  context: XppServerContext,
): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean } | null> {
  const entry = lookupCreatedArtifact(absolutePath);
  if (!entry) return null;

  if (!fs.existsSync(absolutePath)) {
    // Already gone (e.g. removed by hand). Still clean the project + index and
    // forget the ledger entry so the run's state is consistent.
    await removeFromProjectAndForget(absolutePath);
    await cleanupIndexAfterUndo(context, absolutePath, 'deleted');
    return {
      content: [{ type: 'text', text: 'File already removed; cleaned project + index entries for session-created object: ' + absolutePath }],
    };
  }

  const stat = await fsp.stat(absolutePath);
  if (!stat.isFile()) {
    return {
      content: [{ type: 'text', text: 'Refusing to delete non-file path: ' + absolutePath }],
      isError: true,
    };
  }

  fs.unlinkSync(absolutePath);
  const projectNote = await removeFromProjectAndForget(absolutePath);
  const metaNote = compilerCopyNote(await removeCompilerMetadataFor(absolutePath)) + await modelTidyNote(entry) + await companionFileNote(entry) + await skillTidyNote(entry);
  await cleanupIndexAfterUndo(context, absolutePath, 'deleted');

  return {
    content: [{ type: 'text', text: 'Successfully undid file creation (deleted session-created file outside git): ' + absolutePath + projectNote + metaNote + '\nStale index entries cleaned up.' }],
  };
}

/**
 * A resource this session created has its content file beside the descriptor
 * (AxResource\ResourceContent\<Type>\<FileName>). Removed only when the create
 * recorded writing it where no file was (companionFile).
 */
async function companionFileNote(entry: CreatedArtifact | undefined): Promise<string> {
  if (!entry?.companionFile) return '';
  try {
    await fsp.unlink(entry.companionFile);
    return '\nAlso removed its content file: ' + entry.companionFile;
  } catch (e: any) {
    if (e?.code === 'ENOENT') return '';
    return '\n⚠️ Could not remove its content file ' + entry.companionFile + ': ' + (e?.message ?? e);
  }
}

/**
 * A model descriptor this session created leaves more behind than its file: the
 * folders made for it and its configuration entries. Dynamic import for the same
 * reason as removeFromProjectSafe below.
 */
async function modelTidyNote(entry: CreatedArtifact | undefined): Promise<string> {
  if (entry?.objectType !== 'model-descriptor') return '';
  try {
    const { tidyAfterModelUndo } = await import('../write/modelLifecycle.js');
    return await tidyAfterModelUndo(entry.filePath, entry.addedConfigKeys ?? []);
  } catch {
    return '';
  }
}

/**
 * A skill this session created has a folder beside its element: SKILL.md and the
 * resources. Removed only when the create recorded making it (companionDir).
 */
async function skillTidyNote(entry: CreatedArtifact | undefined): Promise<string> {
  if (entry?.objectType !== 'skill' || !entry.companionDir) return '';
  const dir = entry.companionDir.replace(/\\/g, path.sep);
  try {
    await fsp.rm(dir, { recursive: true, force: true });
    return '\nRemoved its SKILL.md folder: ' + entry.companionDir;
  } catch (e: any) {
    return '\n⚠️ Could not remove its SKILL.md folder ' + entry.companionDir + ': ' + (e?.message ?? e);
  }
}

/**
 * Reverse the create's project registration for a deleted path and drop its
 * ledger entry. Returns the line the undo message appends — '' when the ledger
 * never saw this path (a file from an earlier session, or one created outside
 * this server), in which case the .rnrproj is deliberately left alone.
 *
 * Both undo paths go through here so neither can forget the project entry.
 */
async function removeFromProjectAndForget(absolutePath: string): Promise<string> {
  const entry = lookupCreatedArtifact(absolutePath);
  if (!entry) return '';
  await removeFromProjectSafe(entry);
  forgetCreatedArtifact(absolutePath);
  return entry.projectPath
    ? '\nRemoved its project entry from ' + path.basename(entry.projectPath) + '.'
    : '';
}

/**
 * Best-effort reversal of create_d365fo_file's addToProject. Non-fatal: a failure
 * to touch the .rnrproj must never abort the file deletion that already succeeded.
 * Uses a dynamic import to avoid a static dependency cycle with createD365File.ts.
 */
async function removeFromProjectSafe(entry: CreatedArtifact): Promise<void> {
  if (!entry.projectPath) return;
  if (!entry.projectInclude && (!entry.objectType || !entry.objectName)) return;
  try {
    const { ProjectFileManager } = await import('../../workspace/projectFile.js');
    const pfm = new ProjectFileManager();
    if (entry.projectInclude) await pfm.removeIncludeFromProject(entry.projectPath, entry.projectInclude);
    else await pfm.removeFromProject(entry.projectPath, entry.objectType!, entry.objectName!);
  } catch (e) {
    console.error(`[undo] Non-git project cleanup failed (non-fatal): ${e}`);
  }
}

/**
 * Clean up the symbol index, label index, and bridge after a file is reverted or
 * deleted by undo_last_modification. Deleted files: remove stale symbols + labels.
 * Reverted files: re-index from the restored content.
 */
async function cleanupIndexAfterUndo(
  context: XppServerContext,
  filePath: string,
  action: 'deleted' | 'reverted',
): Promise<void> {
  const { symbolIndex } = context;

  try {
    const { deletedCount } = symbolIndex?.removeSymbolsByFile?.(filePath) ?? { deletedCount: 0 };
    console.error(`[undo] Removed ${deletedCount} stale symbol(s) for ${path.basename(filePath)}`);

    const labelCount = symbolIndex?.removeLabelsByFile?.(filePath) ?? 0;
    if (labelCount > 0) {
      console.error(`[undo] Removed ${labelCount} stale label(s) for ${path.basename(filePath)}`);
    }

    try {
      await bridgeRefreshProvider(context.bridge);
    } catch { /* bridge not available */ }

    if (action === 'reverted' && fs.existsSync(filePath)) {
      // Dynamic import to avoid a circular dependency
      const { updateSymbolIndexTool } = await import('./updateSymbolIndex.js');
      await updateSymbolIndexTool({ filePath }, context);
      console.error(`[undo] Re-indexed reverted file: ${path.basename(filePath)}`);
    }
  } catch (e) {
    console.error(`[undo] Index cleanup failed (non-fatal): ${e}`);
  }
}
