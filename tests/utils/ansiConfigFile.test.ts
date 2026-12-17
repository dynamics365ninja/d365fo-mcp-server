/** H-072: a file in the ANSI code page lost its non-ASCII characters, and an edit wrote the loss back. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'ansi-'));
const envPath = join(dir, '.env');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

import { resolveConfigFiles } from '../../src/config/configFile';
import { updateListSetting } from '../../src/utils/envListSetting';
import { envFileProblem, mixedEncodingProblem, notUtf8Problem } from '../../src/utils/textFile';

const ansi = (text: string) => Buffer.from(text, 'latin1');

describe('a configuration file that is not UTF-8', () => {
  it('is a problem when a setting has such a character, not for a comment', () => {
    writeFileSync(envPath, ansi('CUSTOM_MODELS=ContosoExt\nPROJECT_PATH=K:/Dépôt\n'));
    expect(envFileProblem(envPath)).toContain('ANSI code page');
    writeFileSync(envPath, ansi('# dépôt\nCUSTOM_MODELS=ContosoExt\n'));
    expect(envFileProblem(envPath)).toBeNull();
    expect(notUtf8Problem(envPath)).toContain('ANSI code page');
    writeFileSync(envPath, 'PROJECT_PATH=K:/Dépôt\n');
    expect(notUtf8Problem(envPath)).toBeNull();
    expect(notUtf8Problem(join(dir, 'none'))).toBeNull();
  });

  it('a U+FFFD that was saved as UTF-8 is not an encoding problem, and ANSI does not stop a policy reload', () => {
    writeFileSync(envPath, 'PROJECT_PATH=K:/D\uFFFDp\uFFFDt\n');
    expect(envFileProblem(envPath)).toBeNull();
    writeFileSync(envPath, ansi('PROJECT_PATH=K:/Dépôt\n'));
    expect(mixedEncodingProblem(envPath)).toBeNull();
  });

  it('is not written back, be it for a comment', async () => {
    const bytes = ansi('# dépôt\nCUSTOM_MODELS=ContosoExt\n');
    writeFileSync(envPath, bytes);
    const before = process.env.CUSTOM_MODELS;
    try {
      const outcome = await updateListSetting({ envPath, ownedByRealEnv: () => false }, 'CUSTOM_MODELS', { add: 'ContosoCore' });
      expect(outcome).toMatchObject({ persisted: false, note: expect.stringContaining('save the file as UTF-8') });
    } finally {
      if (before === undefined) delete process.env.CUSTOM_MODELS; else process.env.CUSTOM_MODELS = before;
    }
    expect(readFileSync(envPath).equals(bytes)).toBe(true);
  });

  it('JSON: its settings are used, and setup is told not to overwrite it', () => {
    writeFileSync(join(dir, 'd365fo-mcp.json'), ansi('{"a":"Dépôt","b":1}'));
    const files = resolveConfigFiles(dir, { allowEnvOverride: false });
    expect(files.config).toMatchObject({ b: 1 });
    expect(files.unreadable).toMatchObject([{ error: expect.stringContaining('ANSI code page') }]);
  });
});
