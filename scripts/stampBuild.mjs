/** Writes the commit a build was made from to dist/.build-sha, so an eval record names the server that ran. */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const git = command => execSync(`git ${command}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
let sha = 'unknown';
try {
  sha = git('rev-parse --short HEAD') + (git('status --porcelain -- src package.json') ? '-dirty' : '');
} catch { /* not a git checkout */ }
writeFileSync('dist/.build-sha', `${sha}\n`);
