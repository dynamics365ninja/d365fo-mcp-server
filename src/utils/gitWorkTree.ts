import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Is this file in a git work tree? The file itself may be deleted already. The packages folder
 * is often a link into a repository, so the folder is resolved first.
 */
export function inGitWorkTree(filePath: string): boolean {
  let dir = path.dirname(filePath);
  try {
    dir = fs.realpathSync(dir);
  } catch {
    // A deleted folder: walk up the path as it is.
  }
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}
