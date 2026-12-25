/**
 * The index stores a license code's group and license type, as in "Access / Number".
 *
 * The parser returned the license type as `type`, and extract-metadata writes the index type
 * under that same name, so every license code was stored as "<group> / license-code". Run
 * through the real extractor, because neither half is wrong on its own.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let root: string;
let prevMetadataPath: string | undefined;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'license-code-type-'));
  prevMetadataPath = process.env.METADATA_PATH;
  // OUTPUT_PATH is read from the environment when the script is imported.
  process.env.METADATA_PATH = path.join(root, 'out');
});

afterEach(() => {
  if (prevMetadataPath === undefined) delete process.env.METADATA_PATH;
  else process.env.METADATA_PATH = prevMetadataPath;
  fs.rmSync(root, { recursive: true, force: true });
});

/** Extract and build one license code; returns the signature the index holds for it. */
async function indexedSignature(body: string): Promise<string | null> {
  vi.resetModules();
  const { AOT_EXTRACTORS } = await import('../../scripts/extract-metadata');
  const { XppMetadataParser } = await import('../../src/metadata/xmlParser');
  const { XppSymbolIndex } = await import('../../src/metadata/symbolIndex');

  const dir = path.join(root, 'aot', 'AxLicenseCode');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'ContosoRentLicense.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<AxLicenseCode><Name>ContosoRentLicense</Name>${body}</AxLicenseCode>`,
  );

  const stats: any = { totalFiles: 0, licenseCodes: 0, errors: 0 };
  const extractor = AOT_EXTRACTORS.find(e => e.dirs.includes('AxLicenseCode'))!;
  await extractor.run({ parser: new XppMetadataParser(), modelName: 'ContosoExt', stats, isCustom: false }, [dir]);
  expect(stats).toMatchObject({ licenseCodes: 1, errors: 0 });

  const index = new XppSymbolIndex(':memory:', ':memory:');
  try {
    await index.indexMetadataDirectory(path.join(root, 'out'), 'ContosoExt');
    const row = index.db.prepare("SELECT signature FROM symbols WHERE type = 'license-code'").get() as {
      signature: string | null;
    };
    return row.signature;
  } finally {
    index.close();
  }
}

describe('license code in the index', () => {
  it('has the license type from the file', async () => {
    expect(await indexedSignature('<Group>Access</Group><Type>Number</Type>')).toBe('Access / Number');
  });

  it('has only the group when the file states no type', async () => {
    expect(await indexedSignature('<Group>Module</Group>')).toBe('Module');
  });
});
