/**
 * Team rules per object type (D365FO_RULES_PATH), served by the server.
 *
 * Clients load scoped rule files only when the agent touches a matching file, and
 * an MCP write never does — so the server hands them over itself: in prepare, and
 * once per session on the first d365fo_file write of a matching type.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockCreate, mockModify, mockPrepareCreate, mockPrepareChange } = vi.hoisted(() => ({
  mockCreate: vi.fn(), mockModify: vi.fn(), mockPrepareCreate: vi.fn(), mockPrepareChange: vi.fn(),
}));

vi.mock('../../src/tools/write/createD365File', () => ({ handleCreateD365File: mockCreate }));
vi.mock('../../src/tools/write/modifyD365File', async original => ({
  ...(await original<object>()), modifyD365FileTool: mockModify }));
vi.mock('../../src/tools/write/deleteD365File', () => ({ handleDeleteD365File: vi.fn() }));
vi.mock('../../src/tools/xml/generateD365Xml', () => ({ handleGenerateD365Xml: vi.fn() }));
vi.mock('../../src/tools/prepare/prepareCreate.js', () => ({ prepareCreateTool: mockPrepareCreate }));
vi.mock('../../src/tools/prepare/prepareChange.js', () => ({ prepareChangeTool: mockPrepareChange }));
vi.mock('../../src/tools/smart/generateSmart.js', () => ({
  generateSmartTool: async () => ({ content: [{ type: 'text', text: 'scaffolded' }] }),
}));

import { d365foFileTool } from '../../src/tools/d365foFile';
import { generateObjectTool } from '../../src/tools/generateObject';
import { prepareTool, resetRecentPrepares } from '../../src/tools/prepare/prepare';
import {
  resetProjectRulesSession, rulesForObjectTypes, MAX_RULES_CHARS,
} from '../../src/workspace/projectRules';

const TABLE_RULE = 'Every ContosoExt table sets TableGroup and has a primary key index.';
const MENU_RULE = 'Every ContosoExt display menu item is in a privilege.';

let dir: string;
const ctx = {} as any;
const text = (r: any) => r.content[0].text as string;
const file = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call', params: { name: 'd365fo_file', arguments: args },
});
const prep = (args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call', params: { name: 'prepare', arguments: args },
});

beforeEach(() => {
  vi.resetAllMocks();
  resetProjectRulesSession();
  resetRecentPrepares();
  dir = mkdtempSync(path.join(tmpdir(), 'd365fo-rules-'));
  writeFileSync(path.join(dir, 'tables.md'),
    `---\nobjectTypes: [table, table-extension]\n---\n${TABLE_RULE}\n`);
  writeFileSync(path.join(dir, 'menu-items.md'),
    `---\nobjectTypes:\n  - menu-item-display\n---\n${MENU_RULE}\n`);
  writeFileSync(path.join(dir, 'notes.md'), 'No front matter: not a rule file.\n');
  process.env.D365FO_RULES_PATH = dir;
  mockCreate.mockResolvedValue({ content: [{ type: 'text', text: 'created' }] });
  mockModify.mockResolvedValue({ content: [{ type: 'text', text: 'modified' }] });
});

afterEach(() => {
  delete process.env.D365FO_RULES_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe('rule files', () => {
  it('match by the object types in their front matter (inline and block lists)', () => {
    expect(rulesForObjectTypes(['table-extension']).map(r => r.body)).toEqual([TABLE_RULE]);
    expect(rulesForObjectTypes(['menu-item-display']).map(r => r.body)).toEqual([MENU_RULE]);
    expect(rulesForObjectTypes(['class'])).toEqual([]);
  });

  it('are read again when a file changes', () => {
    expect(rulesForObjectTypes(['table'])[0].body).toBe(TABLE_RULE);
    const f = path.join(dir, 'tables.md');
    writeFileSync(f, '---\nobjectTypes: [table]\n---\nChanged rule.\n');
    utimesSync(f, new Date(), new Date(Date.now() + 5_000));
    expect(rulesForObjectTypes(['table'])[0].body).toBe('Changed rule.');
  });

  it('a missing folder is harmless and logged once', async () => {
    process.env.D365FO_RULES_PATH = path.join(dir, 'does-not-exist');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT1' }), ctx);
    const b = await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT2' }), ctx);
    expect(text(a)).toBe('created');
    expect(text(b)).toBe('created');
    expect(log.mock.calls.filter(c => String(c[0]).includes('D365FO_RULES_PATH'))).toHaveLength(1);
    log.mockRestore();
  });

  it('cut long rules at the cap and name the file', async () => {
    writeFileSync(path.join(dir, 'tables.md'), `---\nobjectTypes: [table]\n---\n${'x'.repeat(MAX_RULES_CHARS * 2)}\n`);
    const out = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT' }), ctx));
    expect(out.length).toBeLessThan(MAX_RULES_CHARS + 500);
    expect(out).toContain('tables.md');
  });
});

describe('d365fo_file writes', () => {
  it('append the rules of each type once per session', async () => {
    const t1 = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT1' }), ctx));
    expect(t1).toContain(TABLE_RULE);
    expect(t1).not.toContain(MENU_RULE);

    const m1 = text(await d365foFileTool(
      file({ action: 'create', objectType: 'menu-item-display', objectName: 'ContosoMi' }), ctx));
    expect(m1).toContain(MENU_RULE);
    expect(m1).not.toContain(TABLE_RULE);

    // The same file covers table-extension: already handed over, so not repeated.
    const t2 = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT2' }), ctx));
    const x = text(await d365foFileTool(file({
      action: 'modify', objectType: 'table-extension', objectName: 'CustTable.ContosoExt',
      operation: 'add-field', fieldName: 'ContosoF',
    }), ctx));
    expect(t2).toBe('created');
    expect(x).not.toContain(TABLE_RULE);
  });

  it('a modify is a write too', async () => {
    const x = text(await d365foFileTool(file({
      action: 'modify', objectType: 'table-extension', objectName: 'CustTable.ContosoExt',
      operation: 'add-field', fieldName: 'ContosoF',
    }), ctx));
    expect(x).toContain(TABLE_RULE);
  });

  it('a failed write neither carries nor spends the rules', async () => {
    mockCreate.mockResolvedValueOnce({ content: [{ type: 'text', text: 'boom' }], isError: true });
    const failed = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT' }), ctx));
    expect(failed).not.toContain(TABLE_RULE);
    const ok = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT' }), ctx));
    expect(ok).toContain(TABLE_RULE);
  });

  it('no setting, no rules', async () => {
    delete process.env.D365FO_RULES_PATH;
    const out = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT' }), ctx));
    expect(out).toBe('created');
  });
});

describe('other write paths', () => {
  it('a create with operations[] carries the rules', async () => {
    mockCreate.mockImplementation(async (_request: unknown, _context: unknown, outcome: any) => {
      outcome.finalObjectName = 'ContosoT';
      return { content: [{ type: 'text', text: 'created' }] };
    });
    const out = text(await d365foFileTool(file({
      action: 'create', objectType: 'table', objectName: 'ContosoT',
      operations: [{ operation: 'add-index', indexName: 'ContosoIdx', indexFields: [{ fieldName: 'ContosoF' }] }],
    }), ctx));
    expect(out).toContain('modified');
    expect(out).toContain(TABLE_RULE);
  });

  it('a generate_object scaffold carries the rules', async () => {
    const out = text(await generateObjectTool({
      method: 'tools/call',
      params: { name: 'generate_object', arguments: { mode: 'scaffold', objectType: 'table', name: 'ContosoT', autoCorrect: false } },
    }, ctx));
    expect(out).toContain('scaffolded');
    expect(out).toContain(TABLE_RULE);
  });
});

describe('prepare', () => {
  const reply = (body: string) => ({ content: [{ type: 'text', text: `${body}\n**Grounding token:** \`tok\`` }] });

  it('mode=create includes the rules of the type, and the first write then does not repeat them', async () => {
    mockPrepareCreate.mockResolvedValue(reply('create context'));
    const out = text(await prepareTool(prep({ mode: 'create', objectType: 'table', objectName: 'ContosoT', goal: 'g' }), ctx));
    expect(out).toContain(TABLE_RULE);
    expect(out).toContain('create context');

    const w = text(await d365foFileTool(file({ action: 'create', objectType: 'table', objectName: 'ContosoT' }), ctx));
    expect(w).not.toContain(TABLE_RULE);
  });

  it('mode=change matches the resolved type and its extension', async () => {
    mockPrepareChange.mockResolvedValue(reply('**Object type (resolved):** table\nchange context'));
    const out = text(await prepareTool(prep({ mode: 'change', objectName: 'CustTable', goal: 'g' }), ctx));
    expect(out).toContain(TABLE_RULE);
    expect(out).not.toContain(MENU_RULE);
  });
});
