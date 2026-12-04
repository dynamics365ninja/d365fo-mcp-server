/**
 * The agent, command and skill files of each harness must stay pointers to
 * eval/README.md and must keep the task runner on the sandbox server.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { EVAL_SERVER } from '../../src/eval/sessionEffort';
import { REPO_ROOT } from '../../src/eval/tasks';

const read = (file: string) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const frontmatter = (file: string, key: string) =>
  new RegExp(`^---\\n[\\s\\S]*?^${key}: (.*)$[\\s\\S]*?^---$`, 'm').exec(read(file))?.[1];

const CLAUDE_RUNNER = '.claude/agents/eval-implementer.md';
const COPILOT_RUNNER = '.github/agents/eval-copilot-implementer.agent.md';
const SKILLS = ['eval-run', 'eval-improve'];
const POINTERS = [
  CLAUDE_RUNNER,
  COPILOT_RUNNER,
  '.claude/agents/eval-improver.md',
  '.claude/commands/eval-run.md',
  ...SKILLS.map(s => `.github/skills/${s}/SKILL.md`),
];

describe('eval harness files', () => {
  const headings = [...read('eval/README.md').matchAll(/^## (.+)$/gm)].map(m => m[1]);

  it.each(POINTERS)('%s names only sections eval/README.md has', file => {
    const text = read(file).split(/^---$/m).slice(2).join('');
    expect(text).toContain('eval/README.md');

    const named = [...text.replace(/\n/g, ' ').matchAll(/"([A-Z][A-Za-z ]+)"/g)].map(m => m[1]);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter(n => !headings.includes(n))).toEqual([]);
  });

  it('gives the Claude Code runner MCP tools of the sandbox server only', () => {
    const tools = frontmatter(CLAUDE_RUNNER, 'tools')!.split(',').map(t => t.trim());
    const mcp = tools.filter(t => t.startsWith('mcp__'));

    expect(mcp.length).toBeGreaterThan(0);
    expect(mcp.filter(t => !t.startsWith(`mcp__${EVAL_SERVER}__`))).toEqual([]);
  });

  it('gives the GitHub Copilot runner the sandbox server and no other', () => {
    const tools = [...frontmatter(COPILOT_RUNNER, 'tools')!.matchAll(/'([^']+)'/g)].map(m => m[1]);

    expect(tools).toContain(`${EVAL_SERVER}/*`);
    expect(tools).not.toContain('*');
    expect(tools.filter(t => t.includes('/'))).toEqual([`${EVAL_SERVER}/*`]);
  });

  it.each(SKILLS)('names the %s skill after its folder and runs it only on request', skill => {
    const file = `.github/skills/${skill}/SKILL.md`;

    expect(frontmatter(file, 'name')).toBe(skill);
    expect(frontmatter(file, 'disable-model-invocation')).toBe('true');
  });
});
