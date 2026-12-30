/**
 * Enums the platform defines itself (SelectionField, FormViewOption, …) have no AxEnum file in any
 * package, so validate_code reported them as errors. Their files are embedded in a platform DLL, and
 * the index takes them from there.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import {
  extractSystemEnums,
  findSystemEnum,
  loadExtractedSystemEnums,
  refreshSystemEnums,
} from '../../src/metadata/systemEnums';
import { resolveXppReferences } from '../../src/tools/write/resolveReferences';
import { validateCodeTool } from '../../src/tools/analysis/validateCode';
import { getEnumInfoTool } from '../../src/tools/readers/enumInfo';
import { scheduleStartupReindex } from '../../src/tools/sdlc/modelReindex';

const roots = vi.hoisted(() => ({ packages: '' }));
vi.mock('../../src/utils/configManager', async orig => ({
  ...(await orig<typeof import('../../src/utils/configManager')>()),
  getConfigManager: () => ({
    getContext: () => null,
    ensureLoaded: async () => undefined,
    getCustomPackagesPath: async () => null,
    getDevEnvironmentType: async () => 'traditional',
    getMicrosoftPackagesPath: async () => null,
    getPackagePath: () => roots.packages,
    getModelName: () => null,
    getAutoDetectedModelName: async () => null,
  }),
}));

let root: string;
let index: XppSymbolIndex;

const axEnum = (name: string, ...values: string[]) =>
  `<?xml version="1.0" encoding="utf-8"?>\r\n<AxEnum xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\r\n\t<Name>${name}</Name>\r\n` +
  `\t<EnumValues>\r\n${values.map((v, i) => `\t\t<AxEnumValue>\r\n\t\t\t<Name>${v}</Name>\r\n\t\t\t<Value>${i}</Value>\r\n\t\t</AxEnumValue>`).join('\r\n')}` +
  '\r\n\t</EnumValues>\r\n</AxEnum>';

/** A DLL as the platform ships it: AxEnum files as plain text between other resources and binary data. */
const library = (...files: string[]) =>
  Buffer.concat([
    Buffer.from([0x4d, 0x5a, 0x90, 0, 0xff, 0xfe]),
    Buffer.from('<AxClass><Name>ContosoOther</Name></AxClass>'),
    ...files.flatMap(x => [Buffer.from([0, 0x80, 0xc3, 0x28, 1]), Buffer.from(x)]),
    Buffer.from([0, 0xff]),
  ]);

const SELECTION = axEnum('ContosoSelection', 'Sum', 'Max');
const BOOLEAN = axEnum('boolean', 'false', 'true');
const OLD = library(axEnum('ContosoViewOption', 'Auto', 'Details'), BOOLEAN, SELECTION);
const NEW = library(axEnum('ContosoViewOption', 'Auto', 'Details', 'Beta'), BOOLEAN, SELECTION);

const dllPath = () => path.join(roots.packages, 'bin', 'Microsoft.Dynamics.AX.Metadata.dll');
function install(dll: Buffer): void {
  fs.mkdirSync(path.dirname(dllPath()), { recursive: true });
  fs.writeFileSync(dllPath(), dll);
}

const stored = () => index.db.prepare('SELECT name, value_names FROM system_enums ORDER BY name').all();
const symbol = (name: string, type: string, parentName?: string) =>
  index.addSymbol({ name, type, parentName, filePath: '/x.xml', model: 'ContosoExt' } as any);
const check = (code: string) =>
  resolveXppReferences(code, { db: index.db, getLabelById: () => [], getLabelFileIds: () => [] } as any).violations;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'system-enums-'));
  roots.packages = path.join(root, 'PackagesLocalDirectory');
  index = new XppSymbolIndex(':memory:', ':memory:');
});

afterEach(() => {
  index.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('system enums in the index', () => {
  it('takes the AxEnum files out of the DLL, without the primitive type', () => {
    install(OLD);
    expect(refreshSystemEnums(index.db, [path.join(root, 'none'), roots.packages])).toBe(2);
    expect(findSystemEnum(index.db, 'contosoviewoption')).toEqual({
      installed: true,
      name: 'ContosoViewOption',
      values: ['Auto', 'Details'],
    });
    expect(findSystemEnum(index.db, 'boolean')).toBeNull();
    expect(findSystemEnum(index.db, 'ContosoOther')).toBeNull();
  });

  it('reads the DLL once, and again after a platform update', () => {
    install(OLD);
    refreshSystemEnums(index.db, [roots.packages]);
    expect(refreshSystemEnums(index.db, [roots.packages])).toBeNull();
    install(NEW);
    expect(refreshSystemEnums(index.db, [roots.packages])).toBe(2);
    expect(findSystemEnum(index.db, 'ContosoViewOption')?.values).toContain('Beta');
  });

  it('stores the same through a full build as through a refresh', () => {
    install(NEW);
    const metadata = path.join(root, 'extracted');
    expect(extractSystemEnums([path.join(root, 'none'), roots.packages], metadata)).toBe(2);
    expect(loadExtractedSystemEnums(index.db, metadata)).toBe(2);
    const built = stored();
    expect(refreshSystemEnums(index.db, [roots.packages])).toBeNull(); // the build recorded this DLL
    index.db.exec('DELETE FROM system_enums; DELETE FROM _index_meta');
    refreshSystemEnums(index.db, [roots.packages]);
    expect(stored()).toEqual(built);
  });

  it('goes through the real extract and build scripts', async () => {
    install(OLD);
    const model = path.join(roots.packages, 'ApplicationPlatform', 'ApplicationPlatform', 'AxEnum');
    fs.mkdirSync(model, { recursive: true });
    fs.writeFileSync(path.join(model, 'ContosoStatus.xml'), '<AxEnum><Name>ContosoStatus</Name></AxEnum>');
    const db = path.join(root, 's.db');
    const run = (script: string, mode = 'standard') =>
      promisify(execFile)(process.execPath, ['--import', 'tsx/esm', path.join('scripts', script)], {
        env: {
          ...process.env,
          D365FO_PACKAGE_PATH: roots.packages,
          METADATA_PATH: path.join(root, 'extracted'),
          EXTRACT_MODE: mode,
          DB_PATH: db,
          LABELS_DB_PATH: path.join(root, 'l.db'),
          INCLUDE_LABELS: 'false',
          DEV_ENVIRONMENT_TYPE: 'traditional',
          CUSTOM_MODELS: mode === 'custom' ? 'ContosoExt' : '',
        },
      });
    const extracted = path.join(root, 'extracted', 'ApplicationPlatform', 'system-enums.json');
    await run('extract-metadata.ts');
    // A second run sweeps orphans, and here it cannot read the enums again: the file stays.
    install(Buffer.from('not a library'));
    const second = await run('extract-metadata.ts');
    expect(second.stdout).not.toContain('Pruned');
    expect(fs.existsSync(extracted)).toBe(true);
    await run('build-database.ts');
    const read = () => {
      const built = new XppSymbolIndex(db, path.join(root, 'l.db'));
      try {
        return findSystemEnum(built.db, 'ContosoSelection')?.values;
      } finally {
        built.close();
      }
    };
    expect(read()).toEqual(['Sum', 'Max']);
    // A custom build leaves them alone, also when the extracted file says something else.
    fs.writeFileSync(extracted, JSON.stringify({ source: 'older', enums: [] }));
    await run('build-database.ts', 'custom');
    expect(read()).toEqual(['Sum', 'Max']);
  }, 60_000);

  it('keeps what is stored when the DLL is missing or has no enums', () => {
    install(OLD);
    refreshSystemEnums(index.db, [roots.packages]);
    const before = stored();
    expect(refreshSystemEnums(index.db, [path.join(root, 'none')])).toBeNull();
    install(Buffer.from('not a library'));
    expect(() => refreshSystemEnums(index.db, [roots.packages])).toThrow();
    expect(stored()).toEqual(before);
  });

  it('reads files that are written with other attributes', () => {
    install(
      library(
        SELECTION.replace(/<AxEnum [^>]*>/, '<AxEnum>').replace('<AxEnumValue>', '<AxEnumValue i:type="AxEnumValue">'),
      ),
    );
    expect(refreshSystemEnums(index.db, [roots.packages])).toBe(1);
    expect(findSystemEnum(index.db, 'ContosoSelection')?.values).toEqual(['Sum', 'Max']);
  });

  // Storing the enums that can be read would switch the built-in list off for the others.
  it.each([
    ['is not closed', SELECTION.replace('</AxEnum>', '')],
    ['has no name', SELECTION.replace('<Name>ContosoSelection</Name>', '')],
    ['has no values', axEnum('ContosoSelection')],
    ['has a value without a name', SELECTION.replace('<Name>Sum</Name>', '')],
  ])('stores nothing when one file %s', (_case, broken) => {
    for (const files of [
      [broken, axEnum('ContosoViewOption', 'Auto')],
      [axEnum('ContosoViewOption', 'Auto'), broken],
    ]) {
      install(library(...files));
      expect(() => refreshSystemEnums(index.db, [roots.packages])).toThrow('Metadata.dll');
      expect(stored()).toEqual([]);
    }
    expect(check('SelectionField::Sum;')).toEqual([]);
  });

  it('accepts a name that is there twice', () => {
    install(library(SELECTION, axEnum('CONTOSOSELECTION', 'Sum'), axEnum('ContosoViewOption', 'Auto')));
    refreshSystemEnums(index.db, [roots.packages]);
    expect(stored()).toHaveLength(2);
  });

  it('is filled by the start-up pass, which an older index needs', async () => {
    install(OLD);
    const lines: string[] = [];
    scheduleStartupReindex({ symbolIndex: index } as any, line => lines.push(line), 0);
    await vi.waitFor(() => expect(lines).toContain('Read 2 system enums from the platform DLL'));
    expect(stored()).toHaveLength(2);
  });
});

describe('validate_code on system enums', () => {
  beforeEach(() => {
    install(OLD);
    refreshSystemEnums(index.db, [roots.packages]);
  });

  it('accepts a value, also when a table field has the name of the enum', () => {
    expect(check('ContosoViewOption::Details;')).toEqual([]);
    symbol('ContosoViewOption', 'field', 'ContosoRentEquipmentTable');
    expect(check('ContosoViewOption::Details;')).toEqual([]);
  });

  it('accepts a variable declared with the enum', () => {
    expect(check('ContosoSelection selection = ContosoSelection::Sum;')).toEqual([]);
  });

  it('reports a wrong value with the real ones', () => {
    const [v, ...rest] = check('ContosoSelection::Summ;');
    expect(rest).toEqual([]);
    expect(v).toMatchObject({ kind: 'unknown-enum-value', severity: 'error' });
    expect(v.detail).toContain('Sum, Max');
  });

  it('only warns where a using directive may bring in a .NET enum of the name', () => {
    expect(check('using Contoso.Contracts;\nContosoSelection::Other;')[0].severity).toBe('warning');
    expect(check('Contoso.Contracts.ContosoSelection::Other;')).toEqual([]);
  });

  it('leaves the name to the index when the AOT has a type of it', () => {
    symbol('ContosoSelection', 'class');
    expect(check('ContosoSelection::Sum;')[0]?.kind).toBe('unknown-static-member');
  });

  it('still reports a name nobody defines', () => {
    expect(check('ContosoNoSuchEnum::Value;')[0].kind).toBe('unknown-type');
  });

  it('accepts a table field of the enum in XML', async () => {
    const xml = (type: string) =>
      `<AxTable><Name>ContosoRentEquipmentTable</Name><Fields><AxTableField><Name>Kind</Name><EnumType>${type}</EnumType></AxTableField></Fields></AxTable>`;
    const validate = async (type: string) => {
      const request = {
        method: 'tools/call',
        params: { name: 'validate_code', arguments: { mode: 'references', codeType: 'xml-table', code: xml(type) } },
      };
      const r: any = await validateCodeTool(request as any, { symbolIndex: index } as any);
      return r.content[0].text as string;
    };
    expect(await validate('ContosoSelection')).not.toContain('is not in the symbol index');
    expect(await validate('ContosoNoSuchEnum')).toContain('is not in the symbol index');
  });

  it('leaves an enum that the AOT has too to the index', () => {
    symbol('ContosoSelection', 'enum');
    symbol('Average', 'enum-value', 'ContosoSelection');
    expect(check('ContosoSelection::Average;')).toEqual([]);
  });

  it('accepts enumNum and enumStr of a system enum', () => {
    expect(check('enumNum(ContosoSelection); enumStr(ContosoSelection);')).toEqual([]);
  });

  it('leaves a class the code declares itself alone', () => {
    expect(check('class ContosoSelection { }\nContosoSelection::construct();')).toEqual([]);
  });
});

describe('without the enums of the installed platform', () => {
  it('answers from the built-in list, and only warns about a value it does not have', () => {
    expect(check('SelectionField::Sum; FormViewOption::Details; IsolationLevel::Anything;')).toEqual([]);
    const [v] = check('SelectionField::Summ;');
    expect(v).toMatchObject({ kind: 'unknown-enum-value', severity: 'warning' });
    expect(v.detail).toContain('built in');
  });

  it('does so on an index without the table too', () => {
    index.db.exec('DROP TABLE system_enums');
    expect(findSystemEnum(index.db, 'SelectionField')).toMatchObject({ name: 'SelectionField', installed: false });
  });

  it('stops using that list once the index has the enums, but keeps the names the platform does not list', () => {
    install(OLD);
    refreshSystemEnums(index.db, [roots.packages]);
    expect(findSystemEnum(index.db, 'SelectionField')).toBeNull();
    expect(findSystemEnum(index.db, 'IsolationLevel')).toMatchObject({ installed: false });
  });
});

describe('get_object_info on a system enum', () => {
  const read = async (enumName: string) => {
    const r: any = await getEnumInfoTool(
      { method: 'tools/call', params: { name: 'x', arguments: { enumName } } } as any,
      {
        symbolIndex: index,
      } as any,
    );
    return { text: r.content[0].text as string, isError: !!r.isError };
  };

  it('gives the values of the installed platform', async () => {
    install(OLD);
    refreshSystemEnums(index.db, [roots.packages]);
    const r = await read('ContosoSelection');
    expect(r.isError).toBe(false);
    expect(r.text).toContain('ContosoSelection::Max');
    expect(r.text).toContain('installed platform version');
  });

  it('gives the AOT enum when there is one of the same name', async () => {
    install(OLD);
    refreshSystemEnums(index.db, [roots.packages]);
    const filePath = path.join(root, 'ContosoSelection.xml');
    fs.writeFileSync(filePath, axEnum('ContosoSelection', 'Average'));
    index.addSymbol({ name: 'ContosoSelection', type: 'enum', filePath, model: 'ContosoExt' } as any);
    const r = await read('ContosoSelection');
    expect(r.text).toContain('Average');
    expect(r.text).not.toContain('system enum');
  });

  it('gives the built-in values before the DLL was read, and says so', async () => {
    const r = await read('FormViewOption');
    expect(r.text).toContain('FormViewOption::Details');
    expect(r.text).toContain('Built-in list');
  });

  it('still says not found for a name nobody defines', async () => {
    expect((await read('ContosoNoSuchEnum')).isError).toBe(true);
  });
});
