/**
 * loadEnv Tests
 *
 * Covers:
 *  - default .env path resolved relative to caller's directory
 *  - ENV_FILE override (absolute and relative)
 *  - fallback to process.cwd() only when ENV_FILE is NOT set
 *  - no fallback when ENV_FILE points to a missing file
 *  - relative PATH_VARS resolved relative to the .env file directory
 *  - absolute PATH_VARS left unchanged
 *  - PATH_VARS resolved relative to ENV_FILE directory, not caller directory
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';

// ── Mock dotenv before importing the module under test ───────────────────────
vi.mock('dotenv', () => ({
  default: {
    config: vi.fn(() => ({ parsed: {}, error: undefined })),
  },
}));

import dotenv from 'dotenv';
import { configurationFileFound, loadEnv } from '../../src/utils/loadEnv.js';

const mockConfig = vi.mocked(dotenv.config);

// ── Env-var isolation ────────────────────────────────────────────────────────
const TRACKED_VARS = [
  'ENV_FILE',
  'DB_PATH',
  'LABELS_DB_PATH',
  'METADATA_PATH',
  'DEV_ENVIRONMENT_TYPE',
  'D365FO_DEV_ENVIRONMENT_TYPE',
] as const;
let savedEnv: Partial<Record<string, string>> = {};

beforeEach(() => {
  savedEnv = {};
  for (const key of TRACKED_VARS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  mockConfig.mockReset();
  // Default: dotenv.config succeeds with no output (no env vars changed)
  mockConfig.mockReturnValue({ parsed: {} } as any);
});

afterEach(() => {
  for (const key of TRACKED_VARS) {
    if (savedEnv[key] !== undefined) {
      process.env[key] = savedEnv[key];
    } else {
      delete process.env[key];
    }
  }
});

// Simulate a caller at /repo/src/index.ts → callerDir = /repo/src
// Default envPath resolves to /repo/src/../.env = /repo/.env
// On Windows, file URLs require a drive letter, and path.resolve('/repo/...')
// resolves against the *current working directory's* drive — which is not
// necessarily C:. Derive the drive from process.cwd() so the URL-based path
// and the path.resolve(...) expectations always share the same drive root.
const WIN_DRIVE = process.cwd().slice(0, 1);
const FAKE_CALLER_URL = process.platform === 'win32'
  ? `file:///${WIN_DRIVE}:/repo/src/index.ts`
  : 'file:///repo/src/index.ts';
const REPO_ROOT_ENV = path.resolve('/repo/.env');

// ── Env file path resolution ─────────────────────────────────────────────────
describe('env file path resolution', () => {
  it('uses <repo-root>/.env when ENV_FILE is not set', () => {
    loadEnv(FAKE_CALLER_URL);

    expect(mockConfig).toHaveBeenCalledTimes(1);
    expect(mockConfig).toHaveBeenCalledWith({ path: REPO_ROOT_ENV, quiet: true });
  });

  it('uses ENV_FILE when set to an absolute path', () => {
    process.env.ENV_FILE = '/some/instances/alpha/.env';
    loadEnv(FAKE_CALLER_URL);

    expect(mockConfig).toHaveBeenCalledTimes(1);
    expect(mockConfig).toHaveBeenCalledWith({
      path: path.resolve('/some/instances/alpha/.env'),
      quiet: true,
    });
  });

  it('resolves a relative ENV_FILE against process.cwd()', () => {
    process.env.ENV_FILE = 'instances/alpha/.env';
    loadEnv(FAKE_CALLER_URL);

    expect(mockConfig).toHaveBeenCalledWith({
      path: path.resolve('instances/alpha/.env'),
      quiet: true,
    });
  });
});

// ── Fallback behaviour ───────────────────────────────────────────────────────
describe('fallback behaviour', () => {
  it('falls back to process.cwd() .env when default .env is missing and ENV_FILE is not set', () => {
    mockConfig.mockReturnValueOnce({ error: new Error('ENOENT') } as any);

    loadEnv(FAKE_CALLER_URL);

    // First call: explicit path; second call: no args (process.cwd() fallback)
    expect(mockConfig).toHaveBeenCalledTimes(2);
    expect(mockConfig).toHaveBeenNthCalledWith(1, { path: REPO_ROOT_ENV, quiet: true });
    expect(mockConfig).toHaveBeenNthCalledWith(2, { quiet: true });
  });

  it('does NOT fall back when ENV_FILE is set but the file is missing', () => {
    process.env.ENV_FILE = '/nonexistent/.env.beta';
    mockConfig.mockReturnValueOnce({ error: new Error('ENOENT') } as any);

    loadEnv(FAKE_CALLER_URL);

    // Must NOT call dotenv.config() a second time
    expect(mockConfig).toHaveBeenCalledTimes(1);
  });

  it('does NOT fall back on success even when ENV_FILE is not set', () => {
    loadEnv(FAKE_CALLER_URL);
    expect(mockConfig).toHaveBeenCalledTimes(1);
  });
  it('reports a configuration file found when the .env was read', () => {
    loadEnv(FAKE_CALLER_URL);
    expect(configurationFileFound()).toBe(true);
  });

  it('reports no configuration file when neither the .env nor the fallback exists', () => {
    mockConfig.mockReturnValue({ error: new Error('ENOENT') } as any);
    loadEnv(FAKE_CALLER_URL);
    expect(configurationFileFound()).toBe(false);
  });
});

// ── Relative path resolution for PATH_VARS ───────────────────────────────────
describe('relative path resolution', () => {
  it('resolves DB_PATH relative to the .env file directory', () => {
    // envDir = /repo (default env at /repo/.env)
    mockConfig.mockImplementation(() => {
      process.env.DB_PATH = './data/xpp-metadata.db';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DB_PATH).toBe(path.resolve('/repo', './data/xpp-metadata.db'));
  });

  it('resolves LABELS_DB_PATH relative to the .env file directory', () => {
    mockConfig.mockImplementation(() => {
      process.env.LABELS_DB_PATH = './data/labels.db';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.LABELS_DB_PATH).toBe(path.resolve('/repo', './data/labels.db'));
  });

  it('resolves METADATA_PATH relative to the .env file directory', () => {
    mockConfig.mockImplementation(() => {
      process.env.METADATA_PATH = './metadata';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.METADATA_PATH).toBe(path.resolve('/repo', './metadata'));
  });

  it('does NOT modify absolute DB_PATH', () => {
    mockConfig.mockImplementation(() => {
      process.env.DB_PATH = '/absolute/path/xpp.db';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DB_PATH).toBe('/absolute/path/xpp.db');
  });

  it('does NOT modify absolute METADATA_PATH', () => {
    // Use a POSIX absolute path — Windows-style paths (C:\...) are not
    // recognised as absolute on macOS/Linux by path.isAbsolute.
    mockConfig.mockImplementation(() => {
      process.env.METADATA_PATH = '/absolute/metadata';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.METADATA_PATH).toBe('/absolute/metadata');
  });

  it('resolves paths relative to ENV_FILE directory, not caller directory', () => {
    process.env.ENV_FILE = '/instances/alpha/.env';

    mockConfig.mockImplementation(() => {
      process.env.DB_PATH = './data/xpp.db';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    // envDir = /instances/alpha, not /repo/src
    expect(process.env.DB_PATH).toBe(path.resolve('/instances/alpha', './data/xpp.db'));
  });

  it('anchors unset PATH_VARS to the installation directory, not process.cwd()', () => {
    // Nothing configures them: the wizard writes neither, since all three are
    // advanced settings with defaults. They must still come out absolute and
    // under the installation directory — leaving them unset made every consumer
    // fall back to './data/…' against process.cwd(), which for an npm install
    // is the package directory rather than the directory chosen in setup.
    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DB_PATH).toBe(path.resolve('/repo', './data/xpp-metadata.db'));
    expect(process.env.LABELS_DB_PATH).toBe(path.resolve('/repo', './data/xpp-metadata-labels.db'));
    expect(process.env.METADATA_PATH).toBe(path.resolve('/repo', './extracted-metadata'));
  });

  it('leaves an explicit PATH_VAR alone — the default is the lowest precedence', () => {
    // A path the surrounding OS agrees is absolute: a drive-letter path is one
    // on Windows only, and on the Linux CI it would be treated as relative and
    // resolved against envDir — testing the resolution rule, not this one.
    const chosen = path.resolve('/chosen-install-dir', 'data', 'xpp-metadata.db');
    process.env.DB_PATH = chosen;

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DB_PATH).toBe(chosen);
    // The ones nobody set still get the anchored default.
    expect(process.env.METADATA_PATH).toBe(path.resolve('/repo', './extracted-metadata'));
  });
});

// ── Dev-environment-type alias (external prefixed → internal plain) ───────────
// The public/canonical setting is D365FO_DEV_ENVIRONMENT_TYPE, but the code
// reads the plain DEV_ENVIRONMENT_TYPE. loadEnv bridges the two: prefixed wins,
// a lone plain entry is tolerated as silent legacy.
describe('dev-environment-type alias', () => {
  it('copies the prefixed value into the plain name when only prefixed is set', () => {
    mockConfig.mockImplementation(() => {
      process.env.D365FO_DEV_ENVIRONMENT_TYPE = 'ude';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DEV_ENVIRONMENT_TYPE).toBe('ude');
  });

  it('lets the prefixed value win when both names are set', () => {
    mockConfig.mockImplementation(() => {
      process.env.DEV_ENVIRONMENT_TYPE = 'traditional';
      process.env.D365FO_DEV_ENVIRONMENT_TYPE = 'ude';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DEV_ENVIRONMENT_TYPE).toBe('ude');
  });

  it('preserves a lone plain entry (legacy fallback) when prefixed is unset', () => {
    mockConfig.mockImplementation(() => {
      process.env.DEV_ENVIRONMENT_TYPE = 'traditional';
      return { parsed: {} } as any;
    });

    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DEV_ENVIRONMENT_TYPE).toBe('traditional');
  });

  it('leaves the plain name unset when neither is provided', () => {
    loadEnv(FAKE_CALLER_URL);

    expect(process.env.DEV_ENVIRONMENT_TYPE).toBeUndefined();
  });
});
