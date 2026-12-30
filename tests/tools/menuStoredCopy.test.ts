/** get_object_info(menu) on a host with only the database: the menu comes from the copy the build stored. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

vi.mock('../../src/utils/metadataResolver', async orig => ({
  ...(await orig<typeof import('../../src/utils/metadataResolver')>()),
  resolveDbPathLocally: async () => null,
  remapDbPathLocally: async () => null,
}));
vi.mock('../../src/utils/objectFileLookup', async orig => ({
  ...(await orig<typeof import('../../src/utils/objectFileLookup')>()),
  findD365FileOnDisk: async () => null,
  findAotFilesInAllPackages: async () => [],
}));

const XML = `<?xml version="1.0" encoding="utf-8"?>
<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoMain</Name>
	<Elements>
		<AxMenuElement xmlns="" i:type="AxMenuElementSubMenu">
			<Name>Setup</Name>
			<Elements />
		</AxMenuElement>
	</Elements>
</AxMenu>`;

let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'menu-stored-copy-'));
  // Read by the extraction script when it is imported.
  vi.stubEnv('METADATA_PATH', path.join(root, 'out'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

it('reads the tree of a menu whose file is not on this host', async () => {
  const { AOT_EXTRACTORS } = await import('../../scripts/extract-metadata');
  const { XppMetadataParser } = await import('../../src/metadata/xmlParser');
  const { XppSymbolIndex } = await import('../../src/metadata/symbolIndex');
  const { getObjectInfoTool } = await import('../../src/tools/readers/getObjectInfo');

  const folder = path.join(root, 'aot', 'ContosoExt', 'ContosoExt', 'AxMenu');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'ContosoMain.xml'), XML);
  const stats: any = new Proxy({} as Record<string, number>, { get: (t, k: string) => t[k] ?? 0 });
  const extraction = { parser: new XppMetadataParser(), modelName: 'ContosoExt', stats, isCustom: false };
  for (const extractor of AOT_EXTRACTORS) {
    if (extractor.dirs.includes('AxMenu')) await extractor.run(extraction, [folder]);
  }
  const index = new XppSymbolIndex(':memory:', ':memory:', { storeObjectSource: true });
  await index.indexMetadataDirectory(path.join(root, 'out'), 'ContosoExt');
  // The whole packages folder: a file missing from an existing one reads as a deleted object.
  fs.rmSync(path.join(root, 'aot'), { recursive: true });

  const request = {
    method: 'tools/call',
    params: { name: 'get_object_info', arguments: { objectType: 'menu', name: 'ContosoMain' } },
  };
  const result = (await getObjectInfoTool(request as any, { symbolIndex: index } as any)) as any;
  index.close();
  expect(result.isError).toBeFalsy();
  expect(result.content[0].text).toContain('Setup');
});
