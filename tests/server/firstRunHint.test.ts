/**
 * First-run hint (src/server/firstRunHint.ts): shown only to a stdio server
 * nobody set up, and carried on the results an agent actually reads.
 */
import { describe, it, expect } from 'vitest';
import {
  FIRST_RUN_MARKER,
  INDEX_MIN_BYTES,
  createFirstRunNotice,
  firstRunHint,
  prependNote,
} from '../../src/server/firstRunHint.js';

const unconfigured = {
  unreadable: [],
  stdio: true, configFileFound: false, configuredByEnvironment: false, databaseBytes: 0, fromCheckout: false,
};
const text = (t: string) => ({ content: [{ type: 'text', text: t }] });

describe('firstRunHint', () => {
  it('names the npx setup command for an npm install', () => {
    const hint = firstRunHint(unconfigured);
    expect(hint).toContain(FIRST_RUN_MARKER);
    expect(hint).toContain('npx d365fo-mcp setup');
    expect(hint).toContain('Node.js 24');
  });

  it('names npm run setup for a git checkout', () => {
    const hint = firstRunHint({ ...unconfigured, fromCheckout: true });
    expect(hint).toContain('npm run setup');
    expect(hint).not.toContain('npx d365fo-mcp setup');
  });

  it.each([
    ['an HTTP server (configured through its environment)', { stdio: false }],
    ['a server that read a configuration file', { configFileFound: true }],
    ['a server wired through its environment (.mcp.json env block)', { configuredByEnvironment: true }],
    ['a server with a real index', { databaseBytes: INDEX_MIN_BYTES }],
  ])('stays silent for %s', (_label, override) => {
    expect(firstRunHint({ ...unconfigured, ...override })).toBeNull();
  });
});

describe('firstRunHint for a configuration that cannot be read (H-070)', () => {
  const unreadable = [{ file: 'C:/contoso/d365fo-mcp.json', error: 'Unexpected token' }];

  it.each([
    ['with no index', {}],
    ['with a real index', { databaseBytes: INDEX_MIN_BYTES }],
    ['with a .env that was read', { configFileFound: true }],
  ])('names the file instead of asking for setup, %s', (_label, override) => {
    const hint = firstRunHint({ ...unconfigured, ...override, unreadable });
    expect(hint).toContain('C:/contoso/d365fo-mcp.json: Unexpected token');
    expect(hint).toContain('confirm the target model');
    expect(hint).not.toContain(FIRST_RUN_MARKER);
    expect(hint).not.toContain('setup');
  });
});

it('the hint does not carry what the parser quotes from a secrets.json', () => {
  let error = '';
  try { JSON.parse('{"server":{"apiKey":hunter2secret}}'); } catch (e: any) { error = e.message; }
  expect(error).toContain('hunter2');
  const hint = firstRunHint({ ...unconfigured, unreadable: [{ file: 'C:/contoso/secrets.json', error }] });
  expect(hint).toContain("secrets.json: Unexpected token 'h' (not valid JSON)");
  expect(hint).not.toContain('unter2');
});

describe('firstRunHint across restarts', () => {
  it('still shows after the first start created an empty database in the package', () => {
    // The empty schema measured from an npm install's first start: 413,696 bytes.
    expect(firstRunHint({ ...unconfigured, databaseBytes: 413_696 })).toContain(FIRST_RUN_MARKER);
  });
});

describe('createFirstRunNotice', () => {
  it('passes results through untouched when there is no hint', () => {
    const notice = createFirstRunNotice(undefined);
    const result = text('answer');
    expect(notice('search', result)).toBe(result);
  });

  it('puts the hint in front of the first result only, then on get_workspace_info every time', () => {
    const notice = createFirstRunNotice('HINT');
    expect(notice('search', text('one')).content[0].text).toBe('HINT\n\none');
    expect(notice('search', text('two')).content[0].text).toBe('two');
    expect(notice('get_workspace_info', text('ws')).content[0].text).toBe('HINT\n\nws');
    expect(notice('get_workspace_info', text('ws')).content[0].text).toBe('HINT\n\nws');
  });

  it('does not count a result with no text as having shown the hint', () => {
    const notice = createFirstRunNotice('HINT');
    expect(notice('search', { content: [] })).toEqual({ content: [] });
    expect(notice('search', text('next')).content[0].text).toBe('HINT\n\nnext');
  });
});

describe('prependNote', () => {
  it('leaves non-text first items and later items alone', () => {
    const result = { content: [{ type: 'image', data: 'x' }, { type: 'text', text: 't' }] };
    expect(prependNote(result, 'N')).toEqual(result);
  });

  it('keeps isError and other fields', () => {
    const out = prependNote({ ...text('failed'), isError: true }, 'N');
    expect(out).toEqual({ content: [{ type: 'text', text: 'N\n\nfailed' }], isError: true });
  });
});

it('names an ENV_FILE that is not there, since that may be all that is wrong (H-071)', () => {
  const hint = firstRunHint({ ...unconfigured, missingEnvFile: '.env.contoso' })!;
  expect(hint).toContain(FIRST_RUN_MARKER);
  expect(hint).toContain('ENV_FILE names .env.contoso, and there is no such file');
  expect(firstRunHint({ ...unconfigured, configFileFound: true, missingEnvFile: '.env.contoso' })).toBeNull();
});
