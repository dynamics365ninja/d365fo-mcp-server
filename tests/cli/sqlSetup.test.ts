import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openStore, readSetting, writeSetting } from '../../src/cli/settingsStore.js';
import { parseBlockedData, SQL_DATA_NOTICE } from '../../src/config/axdbSql.js';
import { settingByPath } from '../../src/config/settings.js';
import { configureSql } from '../../src/cli/sqlSetup.js';
const { askSetting, askConfirm, info, warn } = vi.hoisted(() => ({ askSetting: vi.fn(), askConfirm: vi.fn(), info: vi.fn(), warn: vi.fn() }));
vi.mock('../../src/cli/settingsPrompt.js', () => ({ askSetting }));
vi.mock('../../src/cli/ui.js', () => ({ askConfirm, p: { log: { step: vi.fn(), info, warn } } }));
afterEach(() => vi.clearAllMocks());

function withStore(run: (store: ReturnType<typeof openStore>) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'sql-setup-'));
  return run(openStore(dir, null)).finally(() => rmSync(dir, { recursive: true, force: true }));
}

it('blank server disables SQL and skips all remaining questions', () => withStore(async store => {
  writeSetting(store, settingByPath('sql.enabled')!, true);
  askSetting.mockResolvedValueOnce(undefined);
  await configureSql(store);
  expect(askSetting).toHaveBeenCalledTimes(1);
  expect(readSetting(store, settingByPath('sql.enabled')!)).toBe(false);
  // The checkout's own CLI, not a `d365fo-mcp` that may be upstream's or absent.
  expect(info.mock.calls.flat().join(' ')).toContain('config sql');
}));

it('says where the data goes before any question, whichever way SQL is offered', () => withStore(async store => {
  for (const detected of [null, { dbServer: '.', database: 'AxDB' }]) {
    vi.clearAllMocks();
    if (detected) askConfirm.mockResolvedValueOnce(false);
    else askSetting.mockResolvedValueOnce(undefined);
    await configureSql(store, detected);
    expect(warn).toHaveBeenCalledWith(SQL_DATA_NOTICE);
    const first = (detected ? askConfirm : askSetting).mock.invocationCallOrder[0];
    expect(warn.mock.invocationCallOrder[0]).toBeLessThan(first);
  }
}));

it('lets the user open sensitive data for a masked database, and close it again', () => withStore(async store => {
  const blocked = settingByPath('sql.blockedData')!;
  const answer = async (keep: boolean) => {
    vi.clearAllMocks();
    askSetting.mockResolvedValueOnce('localhost').mockResolvedValueOnce('AxDB').mockResolvedValueOnce(true);
    askConfirm.mockResolvedValueOnce(keep);
    await configureSql(store);
    return askConfirm.mock.calls[0];
  };
  const [question, initial] = await answer(true);
  expect(question).toContain('masked');
  expect(initial).toBe(true);
  expect(readSetting(store, blocked)).toBeUndefined();

  await answer(false);
  expect(parseBlockedData((readSetting(store, blocked) as string[]).join(','))).toEqual([]);
  // Asked again, the stored answer is the suggestion.
  expect((await answer(true))[1]).toBe(false);
  expect(readSetting(store, blocked)).toBeUndefined();

  writeSetting(store, blocked, ['default', 'CONTOSO*']);
  await answer(true);
  expect(readSetting(store, blocked)).toEqual(['default', 'CONTOSO*']);
}));

it('asks server then database and certificate only when chosen — never about writes', () => withStore(async store => {
  askSetting.mockResolvedValueOnce('localhost').mockResolvedValueOnce('AxDB').mockResolvedValueOnce(true);
  await configureSql(store);
  expect(askSetting.mock.calls.map(c => c[1].path)).toEqual(['sql.server', 'sql.database', 'sql.trustServerCertificate']);
  expect(readSetting(store, settingByPath('sql.enabled')!)).toBe(true);
  expect(info.mock.calls.flat().join(' ')).toContain('Windows');
  expect(askConfirm.mock.calls.map(c => c[0])).toEqual([expect.stringContaining('data blocked?')]);
}));

it('suggests trusting the certificate for a local server only', () => withStore(async store => {
  askSetting.mockResolvedValueOnce('.').mockResolvedValueOnce('AxDB').mockResolvedValueOnce(true);
  await configureSql(store);
  expect(askSetting.mock.calls[2][2]).toEqual({ initial: 'true' });

  vi.clearAllMocks();
  askSetting.mockResolvedValueOnce('sql.contoso.com').mockResolvedValueOnce('AxDB').mockResolvedValueOnce(false);
  await configureSql(store);
  expect(askSetting.mock.calls[2][2]).toEqual({ initial: undefined });
}));

it('offers the AOS web.config database only after the user opts in', () => withStore(async store => {
  askConfirm.mockResolvedValueOnce(false);
  await configureSql(store, { dbServer: '.', database: 'AxDB' });
  expect(askConfirm).toHaveBeenCalledTimes(1);
  expect(askSetting).not.toHaveBeenCalled();
  expect(readSetting(store, settingByPath('sql.enabled')!)).toBe(false);
}));

it('prefills server and database from the AOS web.config when accepted', () => withStore(async store => {
  askConfirm.mockResolvedValueOnce(true);
  askSetting.mockResolvedValueOnce('.').mockResolvedValueOnce('AxDB_Dev').mockResolvedValueOnce(true);
  await configureSql(store, { dbServer: '.', database: 'AxDB_Dev' });
  expect(askSetting.mock.calls[0][2]).toEqual({ initial: '.' });
  expect(askSetting.mock.calls[1][2]).toEqual({ initial: 'AxDB_Dev' });
  expect(readSetting(store, settingByPath('sql.enabled')!)).toBe(true);
}));

it('does not ask to switch a configured server to the detected one', () => withStore(async store => {
  writeSetting(store, settingByPath('sql.server')!, 'sql.contoso.com');
  askSetting.mockResolvedValueOnce('sql.contoso.com').mockResolvedValueOnce('AxDB').mockResolvedValueOnce(false);
  await configureSql(store, { dbServer: '.', database: 'AxDB' });
  expect(askConfirm.mock.calls.map(c => c[0])).toEqual([expect.stringContaining('data blocked?')]);
  expect(askSetting.mock.calls[0][2]).toEqual({ initial: undefined });
}));
