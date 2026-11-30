/**
 * server.json — the GitHub MCP Registry entry the Copilot app installs from.
 *
 * The registry accepts a publish only when the npm package's `mcpName` equals
 * server.json's `name`, and the client launches `npx <identifier> <args>`, so
 * the entry has to name this package and a command that really runs the stdio
 * server. Versions are not checked here: release.yml sets both to the tag.
 */
import * as fs from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = join(__dirname, '..', '..');
const read = (file: string) => JSON.parse(fs.readFileSync(join(root, file), 'utf8'));

describe('MCP Registry listing', () => {
  const server = read('server.json');
  const pkg = read('package.json');

  it('is owned by the npm package it lists', () => {
    expect(pkg.mcpName).toBe(server.name);
    expect(server.packages).toHaveLength(1);
    expect(server.packages[0]).toMatchObject({ registryType: 'npm', identifier: pkg.name });
  });

  it('launches the stdio server through `serve`, which needs no environment', () => {
    const entry = server.packages[0];
    expect(entry.transport).toEqual({ type: 'stdio' });
    expect(entry.packageArguments).toEqual([{ type: 'positional', value: 'serve' }]);
    expect(entry.environmentVariables ?? []).toEqual([]);
    const cli = fs.readFileSync(join(root, 'src', 'cli', 'index.ts'), 'utf8');
    expect(cli).toMatch(/program\.command\('serve'\)/);
  });

  it('stays within the registry limits', () => {
    expect(server.name).toMatch(/^io\.github\.[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.title.length).toBeLessThanOrEqual(100);
  });
});
