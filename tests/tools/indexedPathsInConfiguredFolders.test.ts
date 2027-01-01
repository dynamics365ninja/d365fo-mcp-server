/**
 * The files behind indexed paths are found in the CONFIGURED packages folders, whether the
 * path is package-relative (custom models of a full build) or the one of a build agent (a
 * downloaded index). Every reader that had a lookup of its own is checked with both.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No packages folder but the configured ones, whatever this machine has.
vi.mock('../../src/utils/packagesRoot', async orig => ({
  ...(await orig<typeof import('../../src/utils/packagesRoot')>()),
  packagesRoots: () => [],
}));

import { XppMetadataParser } from '../../src/metadata/xmlParser';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { listLabelsTool } from '../../src/tools/analysis/listLabels';
import { readLabelFileOnDisk } from '../../src/tools/analysis/labelFileDisk';
import { searchLabelsTool, STALE_MARKER } from '../../src/tools/analysis/searchLabels';
import { getMethodSourceTool } from '../../src/tools/readers/getMethodSource';
import { handleGenerateSmartForm } from '../../src/tools/smart/generateSmartForm';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import { reindexIfChangedOnRead } from '../../src/tools/sdlc/reindexOnRead';
import { registerCustomModel } from '../../src/utils/modelClassifier';
import { findBaseObjectXml } from '../../src/utils/baseObjectXml';
import { getConfigManager } from '../../src/utils/configManager';
import { findTableXmlPath, getFieldControlMap, resetTableXmlIndexCache } from '../../src/utils/fieldControlTypes';
import { findTablesRelatedTo } from '../../src/utils/formLinesTable';
import { findIndexedFileAsync, loadIndexedFileRoots, resetStaleRootCache } from '../../src/utils/indexedFilePath';
import { readIndexedFileSync, readIndexedXml } from '../../src/utils/indexedXmlLookup';
import { findD365FileViaIndex } from '../../src/utils/objectFileLookup';

const MODEL = 'ContosoExt';
const AGENT = '/home/vsts/work/1/s/PackagesLocalDirectory/';
let top: string;
let writable: string;
let packages: string;
let index: XppSymbolIndex;

/** Write `<Package>/<Model>/<rest>` below a packages folder; returns the relative path. */
function write(root: string, rest: string, text: string): string {
  const file = path.join(root, MODEL, MODEL, ...rest.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return `${MODEL}/${MODEL}/${rest}`;
}
const add = (symbol: Record<string, unknown>) => index.addSymbol({ model: MODEL, ...symbol } as any);
const request = (name: string, args: Record<string, unknown>) =>
  ({ method: 'tools/call', params: { name, arguments: args } }) as any;
const textOf = (result: any): string => result.content[0].text;
const context = () => ({ symbolIndex: index, parser: new XppMetadataParser() }) as any;

const helperXml = (methods: string[]) =>
  '<AxClass><Name>ContosoRentHelper</Name><SourceCode><Declaration><![CDATA[public class ContosoRentHelper\n{\n}]]></Declaration><Methods>' +
  methods
    .map(
      m => `<Method><Name>${m}</Name><Source><![CDATA[public void ${m}()\n{\n    info("${m}");\n}]]></Source></Method>`,
    )
    .join('') +
  '</Methods></SourceCode></AxClass>';

beforeEach(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'configured-folders-'));
  writable = path.join(top, 'repo', 'PackagesLocalDirectory');
  packages = path.join(top, 'packages', 'PackagesLocalDirectory');
  fs.mkdirSync(writable, { recursive: true });
  fs.mkdirSync(packages, { recursive: true });
  vi.stubEnv('D365FO_CUSTOM_PACKAGES_PATH', writable);
  vi.stubEnv('D365FO_PACKAGE_PATH', packages);
  vi.stubEnv('D365FO_MICROSOFT_PACKAGES_PATH', packages);
  vi.stubEnv('D365FO_ADDITIONAL_METADATA_PATHS', '');
  resetStaleRootCache();
  resetTableXmlIndexCache();
  index = new XppSymbolIndex(':memory:', ':memory:');
});
afterEach(() => {
  index.close();
  vi.unstubAllEnvs();
  fs.rmSync(top, { recursive: true, force: true });
});

describe.each([
  ['package-relative', ''],
  ['of a build agent', AGENT],
])('an indexed path %s', (_shape, prefix) => {
  const table = (name: string, field = 'Posted') =>
    `<AxTable><Name>${name}</Name><Fields><AxTableField xmlns="" i:type="AxTableFieldReal"><Name>${field}</Name></AxTableField></Fields></AxTable>`;

  it('is read by the object readers', async () => {
    const xml = table('ContosoRentTable');
    const stored = prefix + write(writable, 'AxTable/ContosoRentTable.xml', xml);
    add({ name: 'ContosoRentTable', type: 'table', filePath: stored });

    expect(readIndexedFileSync(stored)).toBe(xml);
    expect((await readIndexedXml(index.getReadDb(), 'ContosoRentTable', ['table']))?.source).toBe('file');
    expect(await findBaseObjectXml('table', 'ContosoRentTable', index)).toBe(xml);
    expect((await findD365FileViaIndex(index, 'table', 'ContosoRentTable'))?.filePath).toBe(
      path.join(writable, MODEL, MODEL, 'AxTable', 'ContosoRentTable.xml'),
    );
  });

  it('gives the source of a method', async () => {
    const stored =
      prefix +
      write(
        writable,
        'AxClass/ContosoRentHelper.xml',
        '<AxClass><Name>ContosoRentHelper</Name><SourceCode><Declaration><![CDATA[public class ContosoRentHelper\n{\n}]]></Declaration>' +
          '<Methods><Method><Name>run</Name><Source><![CDATA[public void run()\n{\n    info("rented");\n}]]></Source></Method></Methods></SourceCode></AxClass>',
      );
    add({ name: 'ContosoRentHelper', type: 'class', filePath: stored });
    add({ name: 'run', type: 'method', parentName: 'ContosoRentHelper', filePath: stored });

    const text = textOf(
      await getMethodSourceTool(
        request('get_method_source', { className: 'ContosoRentHelper', methodName: 'run' }),
        context(),
      ),
    );
    expect(text).toContain('info("rented")');
  });

  it('gives the control types of a view through its query and table', () => {
    add({
      name: 'ContosoRentTable',
      type: 'table',
      filePath: prefix + write(writable, 'AxTable/ContosoRentTable.xml', table('ContosoRentTable', 'Amount')),
    });
    const view =
      prefix +
      write(
        writable,
        'AxView/ContosoRentView.xml',
        '<AxView><Name>ContosoRentView</Name><Fields><AxViewField xmlns="" i:type="AxViewFieldBound"><Name>Amount</Name>' +
          '<DataField>Amount</DataField><DataSource>ContosoRentTable</DataSource></AxViewField></Fields></AxView>',
      );
    add({ name: 'ContosoRentView', type: 'view', filePath: view });
    add({ name: 'Amount', type: 'field', parentName: 'ContosoRentView', filePath: view });

    expect(getFieldControlMap(index.getReadDb(), 'ContosoRentView').get('amount')?.iType).toContain('Real');
  });

  it('is no stale table for the form generator and the lines table search', async () => {
    for (const name of ['ContosoRentTable', 'ContosoRentLine']) {
      add({ name, type: 'table', filePath: prefix + write(packages, `AxTable/${name}.xml`, table(name)) });
    }
    index.db
      .prepare(
        `INSERT INTO table_relations (source_table, target_table, relation_name, model) VALUES ('ContosoRentLine', 'ContosoRentTable', 'Header', ?)`,
      )
      .run(MODEL);

    expect(findTablesRelatedTo(index.getReadDb(), 'ContosoRentTable')).toEqual(['ContosoRentLine']);
    const reply = await handleGenerateSmartForm(
      { name: 'ContosoRentForm', modelName: MODEL, dataSource: 'ContosoRentTable' } as any,
      index,
    );
    expect(textOf(reply)).not.toContain('is stale in the index');
  });

  it('lets a write see that the object belongs to another model', async () => {
    vi.stubEnv('D365FO_MODEL_NAME', MODEL);
    const file = path.join(writable, 'ContosoCore', 'ContosoCore', 'AxClass', 'ContosoCoreHelper.xml');
    const xml =
      '<AxClass><Name>ContosoCoreHelper</Name><SourceCode><Declaration><![CDATA[class ContosoCoreHelper\n{\n}]]></Declaration></SourceCode></AxClass>';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, xml);
    add({
      name: 'ContosoCoreHelper',
      type: 'class',
      model: 'ContosoCore',
      filePath: `${prefix}ContosoCore/ContosoCore/AxClass/ContosoCoreHelper.xml`,
    });

    const reply = await modifyD365FileTool(
      request('modify_d365fo_file', {
        objectType: 'class',
        objectName: 'ContosoCoreHelper',
        operation: 'replace-code',
        oldCode: 'class',
        newCode: 'final class',
      }),
      context(),
    );
    expect((reply as any).isError).toBe(true);
    expect(textOf(reply)).toContain('Refusing to modify "ContosoCoreHelper"');
    expect(fs.readFileSync(file, 'utf8')).toBe(xml);
  });

  it('is the file a write changes', async () => {
    vi.stubEnv('D365FO_MODEL_NAME', MODEL);
    const stored = write(writable, 'AxClass/ContosoRentHelper.xml', helperXml(['run']));
    const file = path.join(writable, stored);
    add({ name: 'ContosoRentHelper', type: 'class', filePath: prefix + stored });
    // The bridge saves by object name; the tool reads the result back from the file it found.
    const replaceCode = vi.fn(async () => {
      fs.writeFileSync(file, helperXml(['done']));
      return { success: true, operation: 'replace-code', objectName: 'ContosoRentHelper', api: 'stub' };
    });

    const reply = await modifyD365FileTool(
      request('modify_d365fo_file', {
        objectType: 'class',
        objectName: 'ContosoRentHelper',
        operation: 'replace-code',
        oldCode: 'info("run");',
        newCode: 'info("done");',
      }),
      { ...context(), bridge: { isReady: true, metadataAvailable: true, replaceCode, refreshProvider: vi.fn() } },
    );
    expect(textOf(reply)).toContain(`**File:** ${file}`);
    expect(textOf(reply)).toContain('info("done");');
  });

  it('leaves no old rows when the file is re-indexed before a read', async () => {
    // Not named PackagesLocalDirectory: removal by the new path alone misses the old rows.
    const metadata = path.join(top, 'Metadata');
    vi.stubEnv('D365FO_CUSTOM_PACKAGES_PATH', metadata);
    vi.stubEnv('REINDEX_ON_READ', 'true');
    registerCustomModel(MODEL);
    const stored = prefix + write(metadata, 'AxClass/ContosoRentHelper.xml', helperXml(['run']));
    add({ name: 'ContosoRentHelper', type: 'class', filePath: stored });
    for (const name of ['run', 'gone'])
      add({ name, type: 'method', parentName: 'ContosoRentHelper', filePath: stored });
    index.touchLastIndexed();
    const later = new Date(Date.now() + 3_600_000);
    fs.utimesSync(path.join(metadata, MODEL, MODEL, 'AxClass', 'ContosoRentHelper.xml'), later, later);

    expect(await reindexIfChangedOnRead('class', 'ContosoRentHelper', context())).toContain('re-indexed');
    expect(index.db.prepare(`SELECT name FROM symbols WHERE parent_name = 'ContosoRentHelper'`).all()).toEqual([
      { name: 'run' },
    ]);
    expect(index.db.prepare('SELECT 1 FROM symbols WHERE file_path = ?').all(stored)).toEqual([]);
  });

  it('leads to the label file', async () => {
    const stored =
      prefix + write(writable, 'AxLabelFile/LabelResources/en-US/ContosoExt.en-US.label.txt', 'RentTitle=Rental\n');
    index.bulkAddLabels(
      ['RentTitle', 'RentGone'].map(labelId => ({
        labelId,
        labelFileId: 'ContosoExt',
        model: MODEL,
        language: 'en-US',
        text: `Rental ${labelId}`,
        filePath: stored,
      })) as any,
    );

    expect(
      textOf(await listLabelsTool(request('labels', { model: MODEL, labelFileId: 'ContosoExt' }), context())),
    ).toContain('RentTitle');
    expect(await readLabelFileOnDisk(index, MODEL, 'ContosoExt')).not.toHaveProperty('error');
    expect(textOf(await searchLabelsTool(request('labels', { query: 'RentGone' }), context()))).toContain(STALE_MARKER);
  });
});

describe('the packages folders', () => {
  it('are searched in the documented order, each once', async () => {
    const additional = path.join(top, 'foundation');
    const microsoft = path.join(top, 'microsoft');
    for (const folder of [additional, microsoft]) fs.mkdirSync(folder);
    vi.stubEnv('D365FO_ADDITIONAL_METADATA_PATHS', `${additional};${writable}`);
    vi.stubEnv('D365FO_MICROSOFT_PACKAGES_PATH', microsoft);
    await getConfigManager().ensureLoaded();
    // packagePath comes back in its real spelling, and a temp folder can have a short 8.3 name.
    const real = (folders: string[]) => folders.map(f => fs.realpathSync.native(f));
    expect(real(await loadIndexedFileRoots())).toEqual(real([writable, additional, packages, microsoft]));
  });

  it('give the copy of the writable folder when both hold the model', async () => {
    const stored = write(packages, 'AxEnum/ContosoStatus.xml', '<AxEnum>old</AxEnum>');
    write(writable, 'AxEnum/ContosoStatus.xml', '<AxEnum>new</AxEnum>');
    expect(readIndexedFileSync(stored)).toBe('<AxEnum>new</AxEnum>');
    expect(readIndexedFileSync(AGENT + stored)).toBe('<AxEnum>new</AxEnum>');
  });

  it('do not replace a file that was deleted from its own folder by a copy in another one', async () => {
    const stored = path.join(packages, write(packages, 'AxEnum/ContosoStatus.xml', '<AxEnum/>'));
    write(writable, 'AxEnum/ContosoStatus.xml', '<AxEnum/>');
    fs.rmSync(stored);
    expect(await findIndexedFileAsync(stored)).toBeNull();
    expect(readIndexedFileSync(stored)).toBeNull();
  });

  it('are where a table is found that is not in the index yet', () => {
    write(writable, 'AxTable/ContosoNewTable.xml', '<AxTable/>');
    expect(findTableXmlPath('ContosoNewTable')).toBe(
      path.join(writable, MODEL, MODEL, 'AxTable', 'ContosoNewTable.xml'),
    );
  });
});
