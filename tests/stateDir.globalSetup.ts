/**
 * Points DB_PATH at a folder of this test run, so what the server keeps beside its index
 * (the backups of a modify, for example) lands there and not in the developer's real data
 * folder or home directory. Set before the workers start, so every worker inherits it.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export default function setup(): () => void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd365fo-mcp-test-state-'));
  process.env.DB_PATH = path.join(dir, 'xpp-metadata.db');
  return () => {
    fs.rmSync(dir, { recursive: true, force: true });
  };
}
