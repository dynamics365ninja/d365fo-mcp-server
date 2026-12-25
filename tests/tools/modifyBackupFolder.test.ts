/**
 * Where a modify keeps its backups, and how long.
 *
 * The copies used to lie next to the metadata file, where TFVC lists each one as a pending
 * add. They now go to `backups` beside the index database and expire after 30 days.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import os from 'os';
import path from 'path';

const DAY = 24 * 60 * 60 * 1000;
const stamp = (time: number) => new Date(time).toISOString().replace(/[:.]/g, '-').replace(/Z$/, '');

describe('the backup folder of a modify', () => {
  let tmpDir: string;
  let typeDir: string;
  let xmlFile: string;
  let backups: string;
  let mod: typeof import('../../src/tools/write/modifyBackup');

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'modify-backup-folder-'));
    typeDir = path.join(tmpDir, 'packages', 'ContosoCore', 'ContosoExt', 'AxClass');
    xmlFile = path.join(typeDir, 'ContosoRentService.xml');
    backups = path.join(tmpDir, 'data', 'backups');
    await fs.mkdir(typeDir, { recursive: true });
    await fs.writeFile(xmlFile, '<AxClass/>', 'utf-8');
    vi.stubEnv('DB_PATH', path.join(tmpDir, 'data', 'xpp-metadata.db'));
    // The clean-up runs once per process: each test gets a module that has not run it yet.
    vi.resetModules();
    mod = await import('../../src/tools/write/modifyBackup');
  });

  afterEach(async () => {
    await mod.expiredBackupsDeleted();
    vi.unstubAllEnvs();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const put = async (name: string, dir = path.join(backups, 'ContosoCore', 'ContosoExt', 'AxClass')) => {
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    await fs.writeFile(file, 'x', 'utf-8');
    return file;
  };
  const exists = (file: string) =>
    fs.access(file).then(
      () => true,
      () => false,
    );

  it.each([false, true])('createBackup=%s: the copy is outside the packages folder', async createBackup => {
    const pending = (await mod.planRecoverableModification(xmlFile, createBackup))!;
    expect(path.dirname(pending.backupPath)).toBe(path.join(backups, 'ContosoCore', 'ContosoExt', 'AxClass'));
    expect(await fs.readFile(pending.backupPath, 'utf-8')).toBe('<AxClass/>');
    expect(await fs.readdir(typeDir)).toEqual(['ContosoRentService.xml']);
  });

  it('the first backup deletes copies older than 30 days and nothing else', async () => {
    const old = await put(`ContosoOld.xml.backup-${stamp(Date.now() - 31 * DAY)}`);
    const oldCounted = await put(`ContosoOld.xml.backup-${stamp(Date.now() - 31 * DAY)}-1`);
    const recent = await put(`ContosoOld.xml.backup-${stamp(Date.now() - 29 * DAY)}`);
    const unreadable = await put('ContosoOld.xml.backup-2020-99-99T00-00-00-000');
    const other = await put('ContosoOld.xml');
    const besideSource = await put(`ContosoOld.xml.backup-${stamp(Date.now() - 31 * DAY)}`, typeDir);

    await mod.createFileBackup(xmlFile);
    await mod.expiredBackupsDeleted();

    expect(await exists(old)).toBe(false);
    expect(await exists(oldCounted)).toBe(false);
    for (const kept of [recent, unreadable, other, besideSource]) expect(await exists(kept), kept).toBe(true);
  });

  it('a new copy of a file last changed long ago stays', async () => {
    // A copy can carry the modified date of its original, so the date in the name counts.
    const longAgo = new Date(Date.now() - 400 * DAY);
    const recent = await put(`ContosoRentService.xml.backup-${stamp(Date.now() - DAY)}`);
    await fs.utimes(recent, longAgo, longAgo);
    await fs.utimes(xmlFile, longAgo, longAgo);

    const backupPath = await mod.createFileBackup(xmlFile);
    await mod.expiredBackupsDeleted();

    expect(await exists(backupPath)).toBe(true);
    expect(await exists(recent)).toBe(true);
  });

  it('an expired entry that cannot be deleted does not fail the backup or stop the clean-up', async () => {
    const name = `ContosoStuck.xml.backup-${stamp(Date.now() - 31 * DAY)}`;
    const old = await put(`ContosoOld.xml.backup-${stamp(Date.now() - 31 * DAY)}`);
    const rm = vi.fn(async (p: string, o?: object) => {
      if (p.includes('ContosoStuck')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      return fs.rm(p, o);
    });
    await put(name);
    vi.resetModules();
    vi.doMock('fs/promises', async orig => ({ ...(await orig<typeof import('fs/promises')>()), rm }));
    try {
      mod = await import('../../src/tools/write/modifyBackup');
      const backupPath = await mod.createFileBackup(xmlFile);
      await mod.expiredBackupsDeleted();
      expect(await exists(backupPath)).toBe(true);
      expect(rm).toHaveBeenCalledTimes(2);
      expect(await exists(old)).toBe(false);
    } finally {
      vi.doUnmock('fs/promises');
    }
  });
});
