/**
 * add-control under a base-form <DataGroup> parent, through modify_d365fo_file.
 *
 * Only a MEMBER of the field group already has a generated control there. The gate
 * used to refuse every bound control without reading the group, so a field kept in a
 * group of its own could not be put on a grid such as CustGroup's, and the remedy it
 * offered ("remove the field from the group") could not be followed. Shipped form
 * extensions do add bound non-member controls there (TAMRebateDeal.GlobalUnifiedPricing,
 * a check box under a grid with <DataGroup>Overview</DataGroup>).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const env = vi.hoisted(() => ({ root: '' }));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => ({
  ...(await orig<typeof import('../../src/bridge/bridgeAdapter')>()),
  bridgeRefreshProvider: vi.fn(async () => ({ success: true })),
  bridgeValidateAfterWrite: vi.fn(async () => null),
}));

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => env.root),
    getModelName: vi.fn(() => 'MyModel'),
    getWriteAnchorModel: vi.fn(() => 'MyModel'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'MyModel'),
    getProjectPath: vi.fn(async () => null),
    getSolutionPath: vi.fn(async () => null),
    getDevEnvironmentType: vi.fn(async () => 'traditional'),
    getCustomPackagesPath: vi.fn(async () => null),
    getMicrosoftPackagesPath: vi.fn(async () => null),
  })),
  fallbackPackagePath: vi.fn(() => env.root),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (m: string) => ({ packageName: m, modelName: m, rootPath: env.root })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({ packageName: p, modelName: m, rootPath: env.root })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', async (orig) => ({
  ...(await orig<typeof import('../../src/utils/modelClassifier')>()),
  registerCustomModel: vi.fn(),
  resolveObjectPrefix: vi.fn(() => ''),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const BASE_FORM = `<?xml version="1.0" encoding="utf-8"?>
<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">
\t<Name>CustGroup</Name>
\t<DataSources>
\t\t<AxFormDataSource xmlns="">
\t\t\t<Name>CustGroup</Name>
\t\t\t<Table>CustGroup</Table>
\t\t</AxFormDataSource>
\t</DataSources>
\t<Design>
\t\t<Controls xmlns="">
\t\t\t<AxFormControl xmlns="" i:type="AxFormGridControl">
\t\t\t\t<Name>Grid</Name>
\t\t\t\t<Type>Grid</Type>
\t\t\t\t<Controls />
\t\t\t\t<DataGroup>Overview</DataGroup>
\t\t\t\t<DataSource>CustGroup</DataSource>
\t\t\t</AxFormControl>
\t\t</Controls>
\t</Design>
</AxForm>
`;

const groupXml = (element: string, name: string, fields: string[]) =>
  `<${element}><Name>${name}</Name><Fields>` +
  fields.map(f => `<AxTableFieldGroupField><DataField>${f}</DataField></AxTableFieldGroupField>`).join('') +
  `</Fields></${element}>`;

const baseTable = (extra = '') => `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CustGroup</Name>
\t${extra}
\t<FieldGroups>${groupXml('AxTableFieldGroup', 'Overview', ['CustGroup', 'Name'])}</FieldGroups>
</AxTable>
`;

const tableExtension = (own: string, extended: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxTableExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CustGroup.MyModel</Name>
\t<FieldGroupExtensions>${extended}</FieldGroupExtensions>
\t<FieldGroups>${own}</FieldGroups>
</AxTableExtension>
`;

const EMPTY_FORM_EXTENSION = `<?xml version="1.0" encoding="utf-8"?>
<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">
\t<Name>CustGroup.MyModel</Name>
\t<ControlModifications />
\t<Controls />
\t<DataSourceModifications />
\t<DataSourceReferences />
\t<DataSources />
\t<Parts />
\t<PropertyModifications />
</AxFormExtension>
`;

let formPath: string;
let tablePath: string;
let extensionPath: string;

function write(file: string, xml: string): string {
  const full = path.join(env.root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, xml, 'utf8');
  return full;
}

const context = (): XppServerContext => {
  const db = {
    prepare: (sql: string) => ({
      all: () => [],
      get: (type?: string, name?: string) => {
        if (!/SELECT file_path FROM symbols/.test(sql) || name !== 'CustGroup') return undefined;
        return type === 'form' ? { file_path: formPath } : type === 'table' ? { file_path: tablePath } : undefined;
      },
      run: () => {},
    }),
  };
  return {
    symbolIndex: {
      searchSymbols: vi.fn(() => []),
      getSymbolByName: vi.fn(() => undefined),
      getCustomModels: vi.fn(() => ['MyModel']),
      db,
      getReadDb: () => db,
    } as any,
    parser: {} as any,
    cache: { get: vi.fn(async () => null), set: vi.fn(async () => {}), generateSearchKey: vi.fn(() => 'k') } as any,
    workspaceScanner: {} as any,
    hybridSearch: {} as any,
    bridge: { isReady: true, metadataAvailable: true } as any,
  };
};

const addCheckBox = (field: string) => modifyD365FileTool({
  method: 'tools/call',
  params: {
    name: 'modify_d365fo_file',
    arguments: {
      objectType: 'form-extension', objectName: 'CustGroup.MyModel', operation: 'add-control',
      parentControl: 'Grid', controlName: `Grid_${field}`, controlType: 'CheckBox',
      controlDataSource: 'CustGroup', controlDataField: field, filePath: extensionPath,
    },
  },
} as CallToolRequest, context());

const text = (r: any) => r.content[0].text as string;
const written = () => fs.readFileSync(extensionPath, 'utf8').includes('<AxFormExtensionControl');

describe('add-control under a base-form DataGroup parent', () => {
  beforeEach(() => {
    env.root = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-member-'));
    formPath = write('Std/Std/AxForm/CustGroup.xml', BASE_FORM);
    tablePath = write('Std/Std/AxTable/CustGroup.xml', baseTable());
    extensionPath = write('MyModel/MyModel/AxFormExtension/CustGroup.MyModel.xml', EMPTY_FORM_EXTENSION);
  });
  afterEach(() => {
    fs.rmSync(env.root, { recursive: true, force: true });
  });

  it('writes the control when the field is not in the group the parent renders', async () => {
    write('MyModel/MyModel/AxTableExtension/CustGroup.MyModel.xml',
      tableExtension(groupXml('AxTableFieldGroup', 'ContosoPriorityGroup', ['ContosoPriority']), ''));

    const r = await addCheckBox('ContosoPriority');

    expect(r.isError, text(r)).toBeFalsy();
    expect(written()).toBe(true);
    expect(text(r)).toContain('does not list `ContosoPriority`');
  });

  it('refuses a field the base table lists in the group', async () => {
    const r = await addCheckBox('Name');

    expect(r.isError).toBe(true);
    expect(text(r)).toContain('`Name` is in that field group');
    expect(written()).toBe(false);
  });

  it('refuses a field a table extension added to the group', async () => {
    write('MyModel/MyModel/AxTableExtension/CustGroup.MyModel.xml',
      tableExtension('', groupXml('AxTableFieldGroupExtension', 'Overview', ['ContosoPriority'])));

    const r = await addCheckBox('ContosoPriority');

    expect(r.isError).toBe(true);
    expect(text(r)).toContain('`ContosoPriority` is in that field group');
    expect(written()).toBe(false);
  });

  it('still refuses when the membership cannot be read', async () => {
    fs.rmSync(tablePath);

    const r = await addCheckBox('ContosoPriority');

    expect(r.isError).toBe(true);
    expect(text(r)).toContain('could not be read');
    expect(written()).toBe(false);
  });

  it('still refuses when the table inherits its field groups', async () => {
    write('Std/Std/AxTable/CustGroup.xml', baseTable('<Extends>ContosoBaseTable</Extends>'));

    const r = await addCheckBox('ContosoPriority');

    expect(r.isError).toBe(true);
    expect(written()).toBe(false);
  });
});
