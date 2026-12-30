/**
 * What the prompts teach, held to the bar of the knowledge topics.
 *
 * No gate read src/prompts, so the data entity guide showed four attributes that do not exist, a
 * call with a missing argument and overrides xppc refuses (H-064). The names are audited against
 * the symbol index in tests/knowledge/apiSymbols.test.ts; here are the code and the tool calls.
 */
import * as fs from 'fs';
import { describe, it, expect } from 'vitest';
import { entryFromMarkdown, promptEntries } from '../../src/eval/audit/promptEntries';
import { extractEntryRefs } from '../../src/eval/audit/knowledgeRefs';
import { runRules } from '../../src/tools/analysis/validateXpp';
import * as schemas from '../../src/server/toolSchemas/index';

const prompts = await promptEntries();
const all = [...prompts, entryFromMarkdown('copilot-instructions', fs.readFileSync('.github/copilot-instructions.md', 'utf8'))];
const textOf = (e: (typeof all)[number]) => [...e.rules, ...(e.examples ?? []).map(x => x.code)].join('\n');
const xpp = prompts.flatMap(e => (e.examples ?? []).filter(x => x.label.startsWith('xpp')).map(x => ({ at: `${e.id} ${x.label}`, code: x.code })));

describe('the prompts', () => {
  it('are read with their examples and names', () => {
    expect(prompts.length).toBeGreaterThanOrEqual(6);
    expect(xpp.length).toBeGreaterThanOrEqual(5);
    const refs = prompts.flatMap(extractEntryRefs).filter(r => r.kind === 'attribute').map(r => r.name);
    expect(refs).toContain('SysOperationLabelAttribute');
  });

  it('have the agent warn before it reads AxDB around the server, and leave the choice to the user', () => {
    for (const file of ['.github/copilot-instructions.md', 'src/prompts/systemInstructions.ts']) {
      const rule = fs.readFileSync(file, 'utf8').split('\n').find(line => line.includes('Do not read the AxDB database through a terminal'));
      expect(rule, file).toContain('on your own initiative, and do not suggest it');
      expect(rule, file).toContain('sent to the AI provider');
      expect(rule, file).toContain('go on once they confirm');
    }
  });

  it('show no X++ that validate_code calls an error', () => {
    expect(xpp.flatMap(x => runRules(x.code, 'xpp').filter(v => v.severity === 'error').map(v => `${x.at}: ${v.rule} ${v.fix}`))).toEqual([]);
  });

  it.each([
    ['an attribute on a data entity class', /\[(?:DataEntityView|PublicCollectionName|PublicEntityName|SysOperationContractAttribute)/],
    ['postBuild and postRun with less than public access', /(?:protected|private) void post(?:Build|Run)\(/],
    ['returnField without the data source argument', /returnField\(\s*tableStr\(\w+\),\s*identifierStr\(/],
    ['a standard label by number: it may not exist in the build', /@SYS\d+/],
    ['a role no build has', /AccountsReceivableClerk(?<!CustInvoiceAccountsReceivableClerk)/],
    ['a duty that references a privilege through a role type', /AxSecurityRolePermissionSet/],
    ['a data entity created as a view', /(?:create|data.entity)[^\n]*objectType\s*[:=]\s*"view"/i],
  ])('do not show %s', (_what, wrong) => {
    expect(prompts.filter(e => wrong.test(textOf(e))).map(e => e.id)).toEqual([]);
  });
});

describe('tool calls in the prompts and the workspace instructions', () => {
  type Tool = { name: string; inputSchema: { properties: Record<string, { enum?: unknown[] }> } };
  const tools = new Map(Object.values(schemas as Record<string, unknown>).flat()
    .filter((t): t is Tool => !!(t as Tool)?.inputSchema?.properties).map(t => [t.name, t]));

  /** Handlers that still route but are not in tools/list (docs/MCP_TOOLS.md). */
  const RETIRED = /^(?:suggest_edt|get_method|batch_get_info)$/;

  it('pass only enum values the tool accepts', () => {
    let checked = 0;
    const wrong: string[] = [];
    for (const e of all) {
      for (const [, name, args] of textOf(e).matchAll(/\b([a-z][a-z0-9_]+)\(([^()]*)\)/g)) {
        if (RETIRED.test(name)) wrong.push(`${e.id}: ${name} is not published`);
        const tool = tools.get(name);
        if (!tool) continue;
        // A whole-object argument is the call itself; a braced value after a key is data.
        const own = args.replace(/^\s*\{([\s\S]*)\}\s*$/, '$1').replace(/\{[^{}]*\}/g, '');
        for (const [, key, value] of own.matchAll(/(\w+)\s*[:=]\s*["']([\w-]+)["']/g)) {
          const values = tool.inputSchema.properties[key]?.enum;
          if (!values) continue;
          checked++;
          if (!values.includes(value)) wrong.push(`${e.id}: ${name}(${key}="${value}")`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(checked).toBeGreaterThan(20);
  });
});
