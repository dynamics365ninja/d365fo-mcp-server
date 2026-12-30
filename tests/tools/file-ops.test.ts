/**
 * File Operation Tools Tests
 * Covers: create_d365fo_file, modify_d365fo_file,
 *         validate_object_naming, verify_d365fo_project
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import path from 'path';
import { validateObjectNamingTool } from '../../src/tools/analysis/validateObjectNaming';
import { getExtensionNamingStyle } from '../../src/utils/modelClassifier';
import { verifyD365ProjectTool } from '../../src/tools/sdlc/verifyD365Project';
import { handleCreateD365File } from '../../src/tools/write/createD365File';
import { modifyD365FileTool, countTopLevelMethodBodies, splitTopLevelMethodBodies, isUnresolvedObjectError, extractMethodNameFromSource } from '../../src/tools/write/modifyD365File';
import { resetEdtBaseTypeCache } from '../../src/tools/smart/generateSmartTable';
import * as debouncedRefresh from '../../src/bridge/debouncedRefresh';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const { mockBridgeReplaceAllFields } = vi.hoisted(() => ({
  mockBridgeReplaceAllFields: vi.fn(async (..._args: any[]) => ({
    success: true,
    message: '✅ Fields replaced',
    fieldsAdded: 1,
  })),
}));

// Mock filesystem — file tools write to disk
vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (p.endsWith('.rnrproj')) {
      return `<Project><ItemGroup><Content Include="AxClass\\ExistingClass.xml" /></ItemGroup></Project>`;
    }
    if (p.endsWith('.xml')) {
      return `<?xml version="1.0"?><AxClass><Name>ExistingClass</Name></AxClass>`;
    }
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async () => {}),
  // Forced pre-modify backup when the target is outside a git work tree
  // (see planRecoverableModification in modifyBackup.ts) copies the file before the bridge write.
  copyFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  // Drive/root paths exist; individual files do not (prevents false "file already exists" errors).
  access: vi.fn(async (p: string) => {
    if (/^[A-Za-z]:[\\\/]?$/.test(p) || p === '/') return; // drive root or fs root
    throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
  }),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false, size: 1024 })),
  readdir: vi.fn(async () => []),
  // The direct-XML writes go through writeFileAtomic: a temp sibling written with
  // writeFile, then renamed over the target (rm cleans the temp up on failure).
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
}));

vi.mock('../../src/bridge/bridgeAdapter', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/bridgeAdapter')>();
  return {
    ...actual,
    bridgeReplaceAllFields: mockBridgeReplaceAllFields,
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'MyModel'),
    // validate_object_naming awaits this so a detection still in flight cannot
    // leave it resolving the prefix for a null model (#833).
    getAutoDetectedModelName: vi.fn(async () => 'MyModel'),
    // Writes are measured against the anchor, not the active model (see getWriteAnchorModel).
    getWriteAnchorModel: vi.fn(() => 'MyModel'),
    getToolProjectSwitch: vi.fn(() => null),
    getPackageNameFromWorkspacePath: vi.fn(() => 'MyPackage'),
    getProjectPath: vi.fn(async () => 'K:\\VSProjects\\MySolution\\MyProject\\MyProject.rnrproj'),
    getSolutionPath: vi.fn(async () => null),
    getDevEnvironmentType: vi.fn(async () => 'traditional'),
    getCustomPackagesPath: vi.fn(async () => null),
    getMicrosoftPackagesPath: vi.fn(async () => null),
  })),
  fallbackPackagePath: vi.fn(() => 'C:\\AosService\\PackagesLocalDirectory'),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/packageResolver', () => ({
  PackageResolver: vi.fn().mockImplementation(() => ({
    resolve: vi.fn(async (modelName: string) => ({
      packageName: modelName,
      modelName,
      rootPath: 'K:\\PackagesLocalDirectory',
    })),
    resolveWithPackage: vi.fn((m: string, p: string) => ({
      packageName: p, modelName: m, rootPath: 'K:\\PackagesLocalDirectory',
    })),
  })),
}));

vi.mock('../../src/utils/modelClassifier', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/utils/modelClassifier')>();
  const getExtensionNamingStyle = vi.fn(() => 'prefix');
  return {
    // Pure word-boundary predicates — the real ones, since they read no configuration.
    endsWithInfix: real.endsWithInfix,
    leadsWithInfix: real.leadsWithInfix,
    // With no prefix resolved (resolveObjectPrefix is '' below) the real helper
    // only takes "_Extension" off; the stand-in does the same without its config reads.
    extensionClassBaseOf: vi.fn((name: string) =>
      name.endsWith('_Extension') ? name.slice(0, -'_Extension'.length) : name),
    registerCustomModel: vi.fn(),
    resolveObjectPrefix: vi.fn(() => ''),
    isNoPrefixMode: vi.fn(() => false),
    isAsGivenNamingMode: vi.fn(() => false),
    applyObjectPrefix: vi.fn((name: string) => name),
    getObjectSuffix: vi.fn(() => ''),
    applyObjectSuffix: vi.fn((name: string) => name),
    getExtensionNamingStyle,
    // Delegates, exactly as the real one does when EXTENSION_CLASS_NAMING_STYLE is
    // unset. A fixed 'prefix' here would quietly change what the tests below mean:
    // several switch getExtensionNamingStyle to 'model-name' and then assert on a
    // CLASS extension, which now asks this function instead.
    getExtensionClassNamingStyle: vi.fn(() => getExtensionNamingStyle()),
    // validate_object_naming derives the extension token from the model's own
    // convention; the identity form keeps these tests on the plain prefix infix.
    deriveExtensionInfix: vi.fn((prefix: string) => prefix),
    isCustomModel: vi.fn(() => true),
    isStandardModel: vi.fn(() => false),
  };
});

// These fixtures create into model "Contoso" while the mocked workspace targets
// "MyModel" — a cross-model write, which d365fo_file now refuses by default. The
// guard has its own suite (tests/utils/crossModelWriteGuard.test.ts); allow it here
// so these tests keep testing the thing they are about.
beforeEach(() => { process.env.D365FO_CROSS_MODEL_WRITE_MODELS = 'Contoso,ContosoRobotics'; });
afterEach(() => {
  delete process.env.D365FO_CROSS_MODEL_WRITE_MODELS;
  // Creates now schedule the provider rebuild instead of awaiting it, so every
  // create leaves module-level state behind that the next test must not inherit.
  debouncedRefresh.cancel();
  debouncedRefresh.resetRefreshTracking();
  resetEdtBaseTypeCache();
});

// ─── Helpers ────────────────────────────────────────────────────────────────

const req = (name: string, args: Record<string, unknown> = {}): CallToolRequest => ({
  method: 'tools/call',
  params: { name, arguments: args },
});

const createMockDb = () => {
  const stmt = { all: vi.fn(() => []), get: vi.fn(() => undefined), run: vi.fn() };
  return { prepare: vi.fn((..._args: any[]) => stmt), stmt };
};

const buildContext = (): XppServerContext => ({
  symbolIndex: {
    searchSymbols: vi.fn(() => []),
    getSymbolByName: vi.fn(() => undefined),
    getCustomModels: vi.fn(() => ['MyModel']),
    db: createMockDb(),
    getReadDb: vi.fn(function(this: any) { return this.db; }),
  } as any,
  parser: {} as any,
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
});

// ─── validate_object_naming ──────────────────────────────────────────────────

describe('validate_object_naming', () => {
  let ctx: XppServerContext;

  beforeEach(() => {
    ctx = buildContext();
    // No existing symbol = no name collision
    (ctx.symbolIndex.db as any).stmt.get.mockReturnValue(undefined);
    (ctx.symbolIndex.db as any).stmt.all.mockReturnValue([]);
  });

  it('passes a name with prefix-separator underscore (Prefix_Name pattern)', async () => {
    // MY_ auto-detected as prefix from first two chars → MY_InvoiceHelper is valid
    const result = await validateObjectNamingTool(
      req('validate_object_naming', { proposedName: 'MY_InvoiceHelper', objectType: 'class' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/valid|pass|no error/i);
  });

  it('passes MY_VendPaymTermsMaintain as security-privilege with explicit modelPrefix', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'MY_VendPaymTermsMaintain',
        objectType: 'security-privilege',
        modelPrefix: 'MY',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    // Name must pass — no ERRORS block (underscore is allowed as prefix separator)
    expect(result.content[0].text).not.toMatch(/ERRORS \(\d/i);
    expect(result.content[0].text).toMatch(/valid|pass|no error/i);
  });

  it('rejects underscore at mid-name position (not a prefix separator)', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'MYVendPaymTerms_Helper',
        objectType: 'class',
        modelPrefix: 'MY',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/underscore/i);
  });

  it('fails a name that exceeds the 81-character AOT limit', async () => {
    const longName = 'A'.repeat(82);
    const result = await validateObjectNamingTool(
      req('validate_object_naming', { proposedName: longName, objectType: 'class' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/exceed|maximum.*81|too long/i);
  });

  it('warns when name approaches the 81-character limit', async () => {
    const nearLimitName = 'A'.repeat(75);
    const result = await validateObjectNamingTool(
      req('validate_object_naming', { proposedName: nearLimitName, objectType: 'class' }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/warn|approaching|75/i);
  });

  it('validates a table-extension name correctly', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'CustTable.MY_Extension',
        objectType: 'table-extension',
        baseObjectName: 'CustTable',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
  });

  it('detects a name collision with existing symbol', async () => {
    (ctx.symbolIndex.db as any).stmt.get.mockReturnValue({
      name: 'CustTable', type: 'table', model: 'ApplicationSuite',
    });

    const result = await validateObjectNamingTool(
      req('validate_object_naming', { proposedName: 'CustTable', objectType: 'table' }),
      ctx,
    );
    expect(result.content[0].text).toMatch(/conflict|collision|already exists|taken/i);
  });

  it('returns error when objectType is missing', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', { proposedName: 'MyClass' }),
      ctx,
    );
    expect(result.isError).toBe(true);
  });

  it('returns error when proposedName is missing', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', { objectType: 'class' }),
      ctx,
    );
    expect(result.isError).toBe(true);
  });

  it('validates all supported objectType values without throwing', async () => {
    const types = [
      'class', 'table', 'form', 'enum', 'edt', 'query', 'view',
      'table-extension', 'class-extension', 'form-extension',
      'menu-item', 'security-privilege', 'security-duty', 'security-role',
      'data-entity',
    ];
    for (const objectType of types) {
      const result = await validateObjectNamingTool(
        req('validate_object_naming', { proposedName: 'MY_TestObject', objectType }),
        ctx,
      );
      expect(result.isError).toBeFalsy();
    }
  });
});

// ─── validate_object_naming — EXTENSION_NAMING_STYLE=model-name ───────────────
// Under the model-name style the extension token is the MODEL NAME (VS default),
// not the prefix infix. The validator must accept Base_ModelName_Extension /
// Base.ModelName and must NOT demand the prefix infix or a "…Extension" element token.
describe('validate_object_naming — model-name style', () => {
  let ctx: XppServerContext;

  beforeEach(() => {
    ctx = buildContext();
    (ctx.symbolIndex.db as any).stmt.get.mockReturnValue(undefined);
    (ctx.symbolIndex.db as any).stmt.all.mockReturnValue([]);
    vi.mocked(getExtensionNamingStyle).mockReturnValue('model-name');
  });

  afterEach(() => {
    vi.mocked(getExtensionNamingStyle).mockReturnValue('prefix');
  });

  it('accepts a model-name class extension without errors', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'CustTable_ContosoRobotics_Extension',
        objectType: 'class-extension',
        baseObjectName: 'CustTable',
        modelName: 'ContosoRobotics',
        modelPrefix: 'CR',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    // The model-name token is correct → no prefix-infix warning, no errors.
    expect(result.content[0].text).not.toMatch(/ERRORS \(\d/);
    expect(result.content[0].text).not.toMatch(/does not include model prefix/);
    expect(result.content[0].text).toMatch(/Extension Style: model-name/);
  });

  it('warns when a class extension uses the prefix infix instead of the model name', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'CustTableCR_Extension',
        objectType: 'class-extension',
        baseObjectName: 'CustTable',
        modelName: 'ContosoRobotics',
        modelPrefix: 'CR',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/does not embed the model name "ContosoRobotics"/);
    expect(result.content[0].text).toMatch(/CustTable_ContosoRobotics_Extension/);
  });

  it('accepts a model-name element extension (Base.ModelName, no "Extension" word)', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'CustTable.ContosoRobotics',
        objectType: 'table-extension',
        baseObjectName: 'CustTable',
        modelName: 'ContosoRobotics',
        modelPrefix: 'CR',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).not.toMatch(/ERRORS \(\d/);
    // Must NOT demand a "…Extension" suffix under model-name style.
    expect(result.content[0].text).not.toMatch(/must end with 'Extension'/);
  });

  it('warns when an element extension uses the prefix token instead of the model name', async () => {
    const result = await validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName: 'CustTable.CRExtension',
        objectType: 'table-extension',
        baseObjectName: 'CustTable',
        modelName: 'ContosoRobotics',
        modelPrefix: 'CR',
      }),
      ctx,
    );
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/should be the model name "ContosoRobotics"/);
  });
});

// ─── verify_d365fo_project ───────────────────────────────────────────────────

describe('verify_d365fo_project', () => {
  it('reports objects found both on disk and in project file', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.access as any).mockResolvedValue(undefined);
    (fsMod.readFile as any).mockImplementation(async (p: string) => {
      if (p.endsWith('.rnrproj')) {
        return `<Project><ItemGroup>
          <Content Include="AxClass\\MyHelper.xml" />
        </ItemGroup></Project>`;
      }
      return `<?xml version="1.0"?><AxClass><Name>MyHelper</Name></AxClass>`;
    });

    const result = await verifyD365ProjectTool(
      req('verify_d365fo_project', {
        objects: [{ objectType: 'class', objectName: 'MyHelper' }],
        modelName: 'Contoso',
        packageName: 'MyPackage',
        projectPath: 'K:\\VSProjects\\MySolution\\MyProject\\MyProject.rnrproj',
      }),
      buildContext(),
    );
    expect((result as any).isError).toBeFalsy();
    expect(result.content[0].text).toContain('MyHelper');
  });

  it('reports missing objects with clear status', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.access as any).mockRejectedValue(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    (fsMod.readFile as any).mockImplementation(async (p: string) => {
      if (p.endsWith('.rnrproj')) return `<Project><ItemGroup></ItemGroup></Project>`;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });

    const result = await verifyD365ProjectTool(
      req('verify_d365fo_project', {
        objects: [{ objectType: 'class', objectName: 'MissingClass' }],
        modelName: 'Contoso',
        packageName: 'MyPackage',
        projectPath: 'K:\\VSProjects\\MySolution\\MyProject\\MyProject.rnrproj',
      }),
      buildContext(),
    );
    expect((result as any).isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/missing|not found|❌/i);
  });

  it('verifies multiple objects at once', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.access as any).mockResolvedValue(undefined);
    (fsMod.readFile as any).mockImplementation(async (p: string) => {
      if (p.endsWith('.rnrproj')) {
        return `<Project><ItemGroup>
          <Content Include="AxClass\\MyHelper.xml" />
          <Content Include="AxTable\\MyTable.xml" />
        </ItemGroup></Project>`;
      }
      return `<?xml version="1.0"?><AxClass><Name>Test</Name></AxClass>`;
    });

    const result = await verifyD365ProjectTool(
      req('verify_d365fo_project', {
        objects: [
          { objectType: 'class', objectName: 'MyHelper' },
          { objectType: 'table', objectName: 'MyTable' },
          { objectType: 'enum', objectName: 'MyEnum' },
        ],
        modelName: 'Contoso',
        packageName: 'MyPackage',
        projectPath: 'K:\\VSProjects\\MySolution\\MyProject\\MyProject.rnrproj',
      }),
      buildContext(),
    );
    expect((result as any).isError).toBeFalsy();
    expect(result.content[0].text).toContain('MyHelper');
    expect(result.content[0].text).toContain('MyTable');
    expect(result.content[0].text).toContain('MyEnum');
  });

  it('verify-all mode: missing objects derives them from the project or asks for one', async () => {
    const result = await verifyD365ProjectTool(req('verify_d365fo_project', {}), buildContext());
    const text = result.content[0].text as string;
    // Objects are now optional: it either verifies every object referenced in a
    // resolvable project, or returns clear guidance — never a raw schema parse error.
    expect(text).toMatch(/Verification Results|no `objects`|no recognizable object/i);
  });
});

// ─── create_d365fo_file ──────────────────────────────────────────────────────

describe('create_d365fo_file', () => {
  beforeEach(async () => {
    // Reset access mock: verify_d365fo_project tests override it; restore the
    // default that makes drive roots accessible but individual files absent.
    const fsMod = await import('fs/promises');
    (fsMod.access as any).mockImplementation(async (p: string) => {
      if (/^[A-Za-z]:[\\\/]?$/.test(p) || p === '/') return;
      throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    });
    (fsMod.readFile as any).mockImplementation(async (p: string) => {
      if (p.endsWith('.rnrproj')) {
        return `<Project><ItemGroup><Content Include="AxClass\\ExistingClass.xml" /></ItemGroup></Project>`;
      }
      if (p.endsWith('.xml')) {
        return `<?xml version="1.0"?><AxClass><Name>ExistingClass</Name></AxClass>`;
      }
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
  });

  it('creates a class file and reports success', async () => {
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'class',
        objectName: 'MyNewClass',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }),
    );
    // fs is fully mocked — writes succeed on all platforms.
    expect((result as any).isError).toBeFalsy();
    expect(result.content[0].text).toMatch(/created|success|MyNewClass/i);
  });

  // #1332: the workspace's project builds MyModel. A modelName naming another
  // model used to be replaced by MyModel without a word, and the guard then
  // compared MyModel with itself.
  describe('a modelName that differs from the active project\'s model', () => {
    const PROJECT = 'K:\\VSProjects\\MySolution\\MyProject\\MyProject.rnrproj';
    const written = async () => {
      const fsMod = await import('fs/promises');
      return (fsMod.writeFile as any).mock.calls.map((c: any[]) => String(c[0]));
    };

    beforeEach(async () => {
      const fsMod = await import('fs/promises');
      (fsMod.readFile as any).mockImplementation(async (p: string) => {
        if (p.endsWith('.rnrproj')) return `<Project><PropertyGroup><Model>MyModel</Model></PropertyGroup></Project>`;
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      });
      (fsMod.writeFile as any).mockClear();
    });

    it('creates the object in the named model, not in the project\'s', async () => {
      // "Contoso" is one of the workspace's models (see the file-wide beforeEach).
      const result = await handleCreateD365File(req('create_d365fo_file', {
        objectType: 'class',
        objectName: 'ContosoTaxTest',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }));

      expect((result as any).isError, result.content[0].text).toBeFalsy();
      const paths = await written();
      expect(paths.some((p: string) => /[\\/]Contoso[\\/]AxClass[\\/]ContosoTaxTest/.test(p))).toBe(true);
      expect(paths.some((p: string) => /[\\/]MyModel[\\/]/.test(p))).toBe(false);
    });

    it('refuses a model the workspace does not develop instead of writing elsewhere', async () => {
      delete process.env.D365FO_CROSS_MODEL_WRITE_MODELS;

      const result = await handleCreateD365File(req('create_d365fo_file', {
        objectType: 'class',
        objectName: 'ContosoTaxTest',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }));

      expect((result as any).isError).toBe(true);
      expect(result.content[0].text).toContain('Refusing to create "ContosoTaxTest" in model "Contoso"');
      expect(await written()).toEqual([]);
    });

    it('refuses a modelName and projectPath that disagree, rather than picking one', async () => {
      const result = await handleCreateD365File(req('create_d365fo_file', {
        objectType: 'class',
        objectName: 'ContosoTaxTest',
        modelName: 'Contoso',
        projectPath: PROJECT,
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
      }));

      expect((result as any).isError).toBe(true);
      expect(result.content[0].text).toContain('modelName "Contoso" and projectPath disagree');
      expect(await written()).toEqual([]);
    });
  });

  it('creates a table-extension file', async () => {
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table-extension',
        objectName: 'CustTable.MY_Extension',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }),
    );
    // fs is fully mocked — writes succeed on all platforms.
    expect((result as any).isError).toBeFalsy();
  });

  it('table-extension create passes properties.fields to the bridge (normalized to WriteFieldParam keys)', async () => {
    // Regression: the bridge create path only forwarded fields for objectType==='table',
    // so a table-extension's properties.fields were dropped and the file got an empty
    // <Fields />. Fields must be forwarded AND normalized to the bridge's WriteFieldParam
    // keys — which are `type`/`edt` (JsonPropertyName), NOT fieldType/extendedDataType.
    // Emitting the wrong keys produced a bare AxTableFieldString with no EDT (eval L2).
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTableExtension\\CustTable.MyExt.xml',
      api: 'IMetaTableExtensionProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table-extension',
        objectName: 'CustTable.MyExt',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: {
          fields: [
            { name: 'LookAheadMonths', edt: 'BudgetNumberOfPeriods', type: 'Integer' },
            { name: 'LookBackMonths', edt: 'BudgetNumberOfPeriods', type: 'Integer' },
          ],
        },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
    const sentParams = createObject.mock.calls[0][0];
    expect(sentParams.objectType).toBe('table-extension');
    expect(sentParams.fields).toEqual([
      { name: 'LookAheadMonths', type: 'Integer', edt: 'BudgetNumberOfPeriods' },
      { name: 'LookBackMonths', type: 'Integer', edt: 'BudgetNumberOfPeriods' },
    ]);
  });

  it('table create resolves a field\'s base type from its EDT when only `edt` is given', async () => {
    // Regression (eval scenario 1 — Equipment Rental): d365fo_file(create, objectType="table")
    // never resolved a field's base type from its EDT — only generateSmartTable/generate_object
    // did. C# CreateTableField() defaults any field whose `type` is unset to AxTableFieldString,
    // so a Real-based EDT (e.g. a daily-rate EDT extending AmountCur) or a Date-based EDT
    // silently became a string field. Reproduced live: a table field `{ name: "DailyRate", edt:
    // "AC_RentDailyRate" }` (EDT extends AmountCur, a Real EDT) was written as
    // i:type="AxTableFieldString" — no build error, just silently wrong, until later X++ against
    // the field (e.g. Qty * DailyRate) fails to compile.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: {
          fields: [
            { name: 'DailyRate', edt: 'ContosoRentDailyRate' }, // no explicit type — must be resolved
          ],
        },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
    const sentParams = createObject.mock.calls[0][0];
    // No index/bridge EDT info available in this unit test — falls back to the name heuristic,
    // which recognizes "...Rate" as Real. The point under test is that `type` is populated
    // AT ALL from the edt, not left undefined (which the bridge treats as "String").
    expect(sentParams.fields[0].type).toBe('Real');
    expect(sentParams.fields[0].edt).toBe('ContosoRentDailyRate');
  });

  it('table create resolves BOTH type and enumType for a field whose EDT is itself Enum-backed', async () => {
    // Regression (eval scenario 2 — sales credit review + audit): the field-type resolution
    // added for the test above handles Real/Date/Int64 EDTs, but an EDT whose OWN base type is
    // Enum (e.g. the standard "Posted" EDT, which extends the "NoYes" enum) only got as far as
    // `type: 'Enum'` — nothing populated `enumType`, so the bridge could not emit a valid
    // AxTableFieldEnum and silently fell back to AxTableFieldString. Reproduced live: a table
    // field `{ name: "Posted", edt: "Posted" }` (no explicit enumType) was written as
    // i:type="AxTableFieldString" with ExtendedDataType=Posted — no build error, just silently
    // the wrong storage kind.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };
    // Distinguish the two DIFFERENT queries this path issues against the same fake db:
    // isEnumName() probes the `symbols` table (is "Posted" itself an enum name? no — it's
    // an EDT), while resolveEdtBaseType()/resolveEdtEnumType() probe `edt_metadata` (what
    // does the "Posted" EDT extend? the "NoYes" enum). A mock that didn't discriminate by
    // SQL text would make isEnumName() false-positive on the edt_metadata row and short
    // -circuit before the code under test ever runs.
    (ctx.symbolIndex.db as any).prepare = vi.fn((sql: string) => ({
      get: (arg: string) => {
        if (/FROM symbols/.test(sql)) return undefined; // isEnumName: "Posted" is not itself an enum
        if (String(arg).toLowerCase() === 'posted') {
          return { extends: null, enum_type: 'NoYes', string_size: null };
        }
        return undefined;
      },
    }));

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: {
          fields: [
            { name: 'Posted', edt: 'Posted' }, // no explicit type/enumType — must be resolved
          ],
        },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
    const sentParams = createObject.mock.calls[0][0];
    expect(sentParams.fields[0].type).toBe('Enum');
    expect(sentParams.fields[0].enumType).toBe('NoYes');
  });

  it('table create routes through the bridge\'s BP-smart createSmartTable path, not the generic createObject/CreateTable RPC', async () => {
    // Regression (eval corpus: L1-table-basic, L3-form-detailstransaction, L4-ssrs-report-basic —
    // 2026-07-06/07 runs, golden_diff missing CacheLookup/ClusteredIndex/PrimaryIndex/
    // ReplacementKey/TitleField1/TitleField2 and all 5 standard FieldGroups). d365fo_file(action=
    // "create", objectType="table") went straight to the bridge's generic createObject RPC, which
    // dispatches to C# CreateTable() — a bare writer that only emits exactly what the caller
    // passed. The bridge ALSO exposes createSmartTable (C# CreateSmartTable()), which auto-derives
    // CacheLookup/TitleField1/TitleField2/PrimaryIndex/ClusteredIndex/ReplacementKey and the 5
    // standard FieldGroups — but only generate_object(mode="scaffold"/"generate", objectType=
    // "table") used it. The plain create verb — the one a generic "create a table" instruction
    // naturally maps to — never did, silently producing a BP-defaults-free skeleton. Fixed by
    // trying createSmartTable first for objectType==='table' and only falling back to the generic
    // path if it's unavailable/fails.
    const createSmartTable = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create (Smart)',
      bpDefaults: {
        cacheLookup: 'Found',
        titleField1: 'Subject',
        titleField2: 'NoteId',
        primaryIndex: 'NoteIdx',
        clusteredIndex: 'NoteIdx',
      },
    }));
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = {
      isReady: true,
      metadataAvailable: true,
      createSmartTable,
      createObject,
      validateObject: vi.fn(async () => null),
    };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: {
          tableGroup: 'Main',
          label: 'My table',
          fields: [{ name: 'NoteId', type: 'String', mandatory: true }],
          indexes: [{ name: 'NoteIdx', fields: ['NoteId'], unique: true }],
        },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createSmartTable).toHaveBeenCalledTimes(1);
    expect(createObject).not.toHaveBeenCalled();

    const sentParams = createSmartTable.mock.calls[0][0];
    expect(sentParams.objectName).toBe('MyTable');
    expect(sentParams.tableGroup).toBe('Main');
    expect(sentParams.label).toBe('My table');
    expect(sentParams.fields).toEqual([{ name: 'NoteId', type: 'String', mandatory: true }]);
    // tableGroup/tableType/label must NOT be duplicated into extraProperties.
    expect(sentParams.extraProperties).toBeUndefined();

    // The BP defaults the smart path chose are the part of its reply that varies.
    expect(result.content[0].text).toMatch(/BP defaults/);
  });

  it('table create falls back to the generic createObject/CreateTable RPC when the bridge has no createSmartTable support', async () => {
    // Same defect as above, opposite side: an older/degraded bridge that only exposes the
    // generic createObject RPC (no createSmartTable) must still succeed via the pre-existing
    // fallback path — the smart-table routing must never be a hard requirement.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create',
    }));
    const ctx = buildContext();
    // No createSmartTable on this bridge mock at all.
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { fields: [{ name: 'NoteId', type: 'String' }] },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
  });

  it('table create resolves a "...DateTime"-named EDT to UtcDateTime, not String', async () => {
    // Regression (eval scenario 2): heuristicEdtBaseType('TransDateTime') used to return
    // undefined (see edt-resolution.test.ts for the root cause), so with no index entry
    // for the EDT either, a field `{ name: "PostedAt", edt: "TransDateTime" }` fell all the
    // way through to the bridge's AxTableFieldString default instead of AxTableFieldUtcDateTime.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };
    // No index entry for TransDateTime — forces the heuristic fallback.
    (ctx.symbolIndex.db as any).stmt.get.mockReturnValue(undefined);

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: {
          fields: [
            { name: 'PostedAt', edt: 'TransDateTime' },
          ],
        },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    const sentParams = createObject.mock.calls[0][0];
    expect(sentParams.fields[0].type).toBe('UtcDateTime');
  });

  it('table create normalizes properties.indexes (indexName/indexFields -> name/fields)', async () => {
    // Regression (eval scenario 1 — Equipment Rental): the only index shape documented
    // anywhere in the tool (modify operation="add-index") is { indexName, indexFields:
    // [{fieldName}] } — and modifyD365File.ts correctly translates those keys before calling
    // the bridge. But d365fo_file(create, objectType="table", properties.indexes=[...]) forwarded
    // properties.indexes UNTRANSLATED. WriteIndexParam has no indexName/indexFields properties,
    // so System.Text.Json silently drops both — create still reports success, but the written
    // index has an empty Name and empty Fields, which xppc rejects at build time ("the name of
    // the '1st' index is not valid"). Reproduced live against a real table create.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml',
      api: 'IMetaTableProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: {
          fields: [{ name: 'MyId', edt: 'RefRecId', type: 'Int64' }],
          indexes: [{ indexName: 'MyIdIdx', alternateKey: true, indexFields: [{ fieldName: 'MyId' }] }],
        },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
    const sentParams = createObject.mock.calls[0][0];
    expect(sentParams.indexes).toEqual([{ name: 'MyIdIdx', fields: ['MyId'], alternateKey: true }]);
  });

  it('enum-extension create forwards properties.enumValues to the bridge as `values`', async () => {
    // Regression (eval scenario 1 — Equipment Rental): only objectType==='enum' populated
    // bridgeParams.values, so an enum-extension's properties.enumValues never reached the
    // bridge. C# CreateEnumExtension(name, modelName, values, properties) happily accepts a
    // values list, but was always invoked with null — the write reported success while
    // <EnumValues /> came back empty on disk. Reproduced live: adding a "Rent" value to the
    // standard NumberSeqModule enum via objectType="enum-extension" wrote an empty
    // <EnumValues /> despite enumValues:[{name:"Rent"}] being passed.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxEnumExtension\\NumberSeqModule.MyExt.xml',
      api: 'IMetaEnumExtensionProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'enum-extension',
        objectName: 'NumberSeqModule',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { enumValues: [{ name: 'Rent', label: '@Contoso:RentModule' }] },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
    const sentParams = createObject.mock.calls[0][0];
    expect(sentParams.values).toEqual([{ name: 'Rent', label: '@Contoso:RentModule' }]);
  });

  it('edt create translates properties.edtType to the bridge\'s BaseType key', async () => {
    // Regression (eval scenario 1 — Equipment Rental): C# CreateEdt() picks the concrete
    // AxEdt subclass via `properties.TryGetValue("BaseType", ...)` — a literal, case-sensitive
    // dictionary lookup. The tool's documented/schema property name is `edtType` (see
    // suggest_edt / prepare / d365fo_file docs), so it never matched and every bridge-created
    // EDT silently defaulted to AxEdtString no matter what type was requested. Verified live:
    // edtType:"Real" + extends:"AmountCur" wrote i:type="AxEdtString" to disk.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxEdt\\MyDailyRate.xml',
      api: 'IMetaEdtProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'edt',
        objectName: 'DailyRate',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { label: '@Contoso:DailyRate', extends: 'AmountCur', edtType: 'Real' },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(createObject).toHaveBeenCalledTimes(1);
    const sentParams = createObject.mock.calls[0][0];
    expect(sentParams.properties.BaseType).toBe('Real');
    expect(sentParams.properties.edtType).toBeUndefined();
    expect(sentParams.properties.Extends ?? sentParams.properties.extends).toBe('AmountCur');
  });

  it('edt create takes the base type from the EDT it extends when edtType is omitted', async () => {
    // extends:"AmountCur" alone reached CreateEdt with no BaseType and was written as
    // AxEdtString — a string EDT extending a real one, and every field on it mistyped.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxEdt\\MyRebateAmount.xml',
      api: 'IMetaEdtProvider.Create',
    }));
    const readEdt = vi.fn(async (name: string) => ({ name, baseType: 'Real' }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, readEdt, validateObject: vi.fn(async () => null) };

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'edt',
        objectName: 'MyRebateAmount',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { label: '@Contoso:RebateAmount', extends: 'MyTestAmountCurParent' },
      }),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(readEdt).toHaveBeenCalledWith('MyTestAmountCurParent');
    expect(createObject.mock.calls[0][0].properties.BaseType).toBe('Real');
  });

  it('edt create accepts edtType in the AxEdt* form the XML uses', async () => {
    // The C# switch knows `real`, not `axedtreal` — the prefixed spelling fell through to AxEdtString.
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxEdt\\MyRebatePct.xml',
      api: 'IMetaEdtProvider.Create',
    }));
    const ctx = buildContext();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, createObject, validateObject: vi.fn(async () => null) };

    await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'edt',
        objectName: 'MyRebatePct',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { label: '@Contoso:RebatePct', extends: 'Percent', edtType: 'AxEdtReal' },
      }),
      ctx,
    );

    expect(createObject.mock.calls[0][0].properties.BaseType).toBe('Real');
  });

  it('blocks form-extension create when xmlContent uses the malformed control shape', async () => {
    // Guard: the deserializer-rejecting shape an AI tends to hand-write
    // (AxFormControlExtension / ParentControlName / FormControlExtension-wrapping / AxFormIntControl)
    // must be caught at write time with the correct template — not silently written.
    const malformed =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>BudgetControlConfiguration.MyExt</Name>\n` +
      `\t<Controls>\n` +
      `\t\t<AxFormControlExtension>\n` +
      `\t\t\t<Name>X</Name>\n` +
      `\t\t\t<ParentControlName>Tab</ParentControlName>\n` +
      `\t\t\t<FormControlExtension>\n` +
      `\t\t\t\t<AxFormIntControl><Name>X</Name></AxFormIntControl>\n` +
      `\t\t\t</FormControlExtension>\n` +
      `\t\t</AxFormControlExtension>\n` +
      `\t</Controls>\n` +
      `</AxFormExtension>`;

    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'form-extension',
        objectName: 'BudgetControlConfiguration.MyExt',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        overwrite: true,
        xmlContent: malformed,
      }),
    );

    expect((result as any).isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toMatch(/AxFormExtensionControl xmlns=""/);   // correct wrapper shown
    expect(text).toMatch(/AxFormIntegerControl/);              // correct integer element shown
    expect(text).toMatch(/<Parent>/);                          // correct parent element shown
  });

  it('auto-converts bare extension name to dot-notation (Case C fix)', async () => {
    // Bug: objectType="table-extension", objectName="PurchTable" (no dot) used to
    // fall into NORMAL CASE of applyObjectPrefix and produce "ContosoPurchTable".
    // Fix: Case C should append ".Extension" so applyObjectPrefix handles it correctly.
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'table-extension',
        objectName: 'PurchTable',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }),
    );
    // fs is fully mocked — writes succeed on all platforms.
    // We inspect the path embedded in the message: it must use dot-notation
    // (PurchTable.<something>Extension.xml) and NOT a flat prefix (MyModelPurchTable.xml).
    const text: string = result.content[0].text;
    expect(text).toMatch(/PurchTable[.][^/\\]*[Ee]xtension/);
    expect(text).not.toMatch(/MyModelPurchTable|[A-Za-z]+PurchTable\.xml/);
  });

  it('supports security-duty-extension: dot-notation naming + AxSecurityDutyExtension folder + XML', async () => {
    // Gap found live (2026-07-01 usage-examples eval, scenario 2): d365fo_file had no
    // security-duty-extension/security-role-extension objectType even though
    // AxSecurityDutyExtension/AxSecurityRoleExtension are real, common Microsoft AOT
    // types (e.g. ApplicationCommon\AxSecurityDutyExtension\BatchJobMaintain...xml) used
    // to add a privilege to an EXISTING duty without overlaying it. Verifies the bare
    // base name ("SalesOrderProgressInquire") follows the same dot-notation path as
    // menu-extension/table-extension, lands in the AxSecurityDutyExtension folder, and
    // the written XML references the given privilege.
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'security-duty-extension',
        objectName: 'SalesOrderProgressInquire',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { privileges: ['ContosoSalesPostingAuditLogView'] },
      }),
    );
    const text: string = result.content[0].text;
    expect((result as any).isError).not.toBe(true);
    expect(text).toMatch(/AxSecurityDutyExtension/);
    expect(text).toMatch(/SalesOrderProgressInquire[.][^/\\]*[Ee]xtension/);
    expect(text).not.toMatch(/[A-Za-z]+SalesOrderProgressInquire\.xml/);
  });

  it('supports security-role-extension: dot-notation naming + AxSecurityRoleExtension folder + XML', async () => {
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'security-role-extension',
        objectName: 'SystemUser',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
        properties: { duties: ['ContosoAuditInquireDuty'] },
      }),
    );
    const text: string = result.content[0].text;
    expect((result as any).isError).not.toBe(true);
    expect(text).toMatch(/AxSecurityRoleExtension/);
    expect(text).toMatch(/SystemUser[.][^/\\]*[Ee]xtension/);
    expect(text).not.toMatch(/[A-Za-z]+SystemUser\.xml/);
  });

  it('auto-converts bare class-extension name to _Extension form (Case D fix)', async () => {
    // Bug: objectType="class-extension", objectName="SalesFormLetter" (no "_Extension"
    // suffix) used to have no dot and not end in "_Extension", so it fell into
    // applyObjectPrefix's NORMAL CASE and was treated as a brand-new object — wrongly
    // producing "<Prefix>SalesFormLetter" (e.g. "CrSalesFormLetter"). class-extension
    // was the only extension type missing the bare-name normalisation that the
    // dot-notation types got in Case C.
    // Fix: Case D appends "_Extension" so applyObjectPrefix routes it through the
    // extension-class branch.
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'class-extension',
        objectName: 'SalesFormLetter',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }),
    );
    // applyObjectPrefix is mocked to identity here, so the message path reflects the
    // effectiveObjectName transformation only: it must be "SalesFormLetter_Extension.xml"
    // and NOT the bare "SalesFormLetter.xml" (which would prove Case D did not fire and
    // the name would later be mangled by the real applyObjectPrefix NORMAL CASE).
    const text: string = result.content[0].text;
    expect(text).toMatch(/SalesFormLetter_Extension\.xml/);
    expect(text).not.toMatch(/[\\/]SalesFormLetter\.xml/);
  });

  it('Case D × model-name style: bare class-extension name produces Base_ModelName_Extension', async () => {
    // Verify that Case D (append _Extension) + Case B (strip model-name infix) +
    // applyObjectPrefix (model-name branch) all compose correctly when
    // EXTENSION_NAMING_STYLE=model-name.
    // Input:  objectType="class-extension", objectName="SalesFormLetter" (bare, no suffix)
    // Expected output file: SalesFormLetter_ContosoRobotics_Extension.xml
    //   1. Case D: "SalesFormLetter" → "SalesFormLetter_Extension"
    //   2. applyObjectPrefix (model-name branch): injects model name →
    //      "SalesFormLetter_ContosoRobotics_Extension"
    // applyObjectPrefix is mocked to identity, so we can only confirm Case D fired
    // (name ends with _Extension and is not the bare name). The configManager mock
    // returns 'MyModel' as model name, so we verify the _Extension suffix is present.
    vi.mocked(getExtensionNamingStyle).mockReturnValue('model-name');
    try {
      const result = await handleCreateD365File(
        req('create_d365fo_file', {
          objectType: 'class-extension',
          objectName: 'SalesFormLetter',
          modelName: 'ContosoRobotics',
          packageName: 'ContosoRobotics',
          packagePath: 'K:\\PackagesLocalDirectory',
          addToProject: false,
        }),
      );
      const text: string = result.content[0].text;
      // Case D must have fired: _Extension suffix present
      expect(text).toMatch(/SalesFormLetter_Extension\.xml/);
      // Must NOT fall into the NORMAL CASE (prefix-prepend on bare name)
      expect(text).not.toMatch(/[\\/]SalesFormLetter\.xml/);
    } finally {
      vi.mocked(getExtensionNamingStyle).mockReturnValue('prefix');
    }
  });

  it('creates a class from custom xmlContent (hybrid scenario)', async () => {
    const xml = `<?xml version="1.0"?><AxClass><Name>MyHybridClass</Name></AxClass>`;
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'class',
        objectName: 'MyHybridClass',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        xmlContent: xml,
        addToProject: false,
      }),
    );
    // fs is fully mocked — writes succeed on all platforms.
    expect((result as any).isError).toBeFalsy();
  });

  it('rejects HTML-entity-escaped xmlContent instead of silently writing garbage', async () => {
    const escaped = `&lt;?xml version="1.0"?&gt;&lt;AxClass&gt;&lt;Name&gt;MyHybridClass&lt;/Name&gt;&lt;/AxClass&gt;`;
    const result = await handleCreateD365File(
      req('create_d365fo_file', {
        objectType: 'class',
        objectName: 'MyHybridClass',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        xmlContent: escaped,
        addToProject: false,
      }),
    );
    expect((result as any).isError).toBeTruthy();
    expect((result as any).content[0].text).toMatch(/HTML-entity-escaped/);
  });

  it('returns error when objectType is missing', async () => {
    await expect(
      handleCreateD365File(req('create_d365fo_file', { objectName: 'Foo', modelName: 'Contoso' })),
    ).rejects.toThrow();
  });

  it('returns error when objectName is missing', async () => {
    await expect(
      handleCreateD365File(req('create_d365fo_file', { objectType: 'class', modelName: 'Contoso' })),
    ).rejects.toThrow();
  });
});

// ─── modify_d365fo_file ──────────────────────────────────────────────────────

describe('modify_d365fo_file', () => {
  let ctx: XppServerContext;

  beforeEach(() => { ctx = buildContext(); });

  it('returns bridge-required error when bridge is not available', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxClass><Name>ExistingClass</Name><SourceCode><Declaration><![CDATA[public class ExistingClass {}]]></Declaration><Methods /></SourceCode></AxClass>`,
    );

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'class',
        objectName: 'ExistingClass',
        operation: 'add-method',
        methodName: 'run',
        methodCode: 'ttsbegin;\nttscommit;',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxClass\\ExistingClass.xml',
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/bridge is not available/i);
  });

  it('returns error when required args are missing', async () => {
    const result = await modifyD365FileTool(req('modify_d365fo_file', {}), ctx);
    expect(result.isError).toBe(true);
  });

  it('returns error when file cannot be read', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockRejectedValueOnce(
      Object.assign(new Error('ENOENT'), { code: 'ENOENT' }),
    );

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'class',
        objectName: 'Missing',
        operation: 'add-method',
        methodName: 'run',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxClass\\Missing.xml',
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/cannot read|error|file/i);
  });

  it('replace-code returns bridge-required error without bridge', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxClass><Name>MyClass</Name><SourceCode>` +
      `<Declaration><![CDATA[public class MyClass {}]]></Declaration>` +
      `<Methods><Method><Name>run</Name><Source><![CDATA[public void run()\n{\n    return false;\n}]]></Source></Method></Methods>` +
      `</SourceCode></AxClass>`,
    );

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'class',
        objectName: 'MyClass',
        operation: 'replace-code',
        methodName: 'run',
        oldCode: 'return false;',
        newCode: 'return true;',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxClass\\MyClass.xml',
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/bridge is not available/i);
  });

  it('add-index maps indexFields objects to a flat field-name string[] for the bridge', async () => {
    // Regression: indexFields is documented as [{ fieldName, direction? }], but the
    // bridge's addIndex expects string[]. Passing the objects straight through made
    // the C# side fail to deserialize [{fieldName:…}] into List<string>, surfacing as
    // a null bridge result misreported as "could not resolve table".
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = {
      isReady: true,
      metadataAvailable: true,
      addIndex,
      // bridgeValidateAfterWrite is fire-and-forget; provide a no-op surface.
      validateObject: vi.fn(async () => null),
    };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        indexAllowDuplicates: false,
        indexAlternateKey: true,
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addIndex).toHaveBeenCalledTimes(1);
    const [tableName, indexName, fields, allowDuplicates, alternateKey] = addIndex.mock.calls[0];
    expect(tableName).toBe('ContosoRentEquipmentTable');
    expect(indexName).toBe('EquipmentIdx');
    // The critical assertion: a flat array of strings, not [{ fieldName }] objects.
    expect(fields).toEqual(['ContosoRentEquipmentId']);
    expect(allowDuplicates).toBe(false);
    expect(alternateKey).toBe(true);
  });

  it('add-relation maps relationConstraints {fieldName,relatedFieldName} to {field,relatedField}', async () => {
    // Regression: relationConstraints is documented as [{ fieldName, relatedFieldName }] but the
    // C# WriteRelationConstraint deserializes { field, relatedField }. Without remapping, C# sees
    // null keys and silently writes a relation with empty constraints (no error, corruption at
    // compile time).
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addRelation = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = {
      isReady: true,
      metadataAvailable: true,
      addRelation,
      validateObject: vi.fn(async () => null),
    };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-relation',
        relationName: 'ContosoRentCategory',
        relatedTable: 'ContosoRentCategoryTable',
        relationConstraints: [{ fieldName: 'CategoryId', relatedFieldName: 'CategoryId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addRelation).toHaveBeenCalledTimes(1);
    const [, , , constraints] = addRelation.mock.calls[0];
    expect(constraints).toEqual([{ field: 'CategoryId', relatedField: 'CategoryId' }]);
  });

  it('surfaces the real bridge error (not a generic "could not resolve") on a non-resolution failure', async () => {
    // Regression for the masking bug: adapter catch used to swallow the C# error and
    // return null, which the tool reported as "could not resolve table". Now the real
    // message must come through.
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => {
      throw new Error("Bridge error [BadRequest]: index 'EquipmentIdx' already exists");
    });
    const refreshProvider = vi.fn(async () => ({ refreshed: true, elapsedMs: 1 }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addIndex, refreshProvider };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/already exists/i);
    // A non-resolution failure must NOT trigger the refresh+retry, and must NOT be
    // dressed up as "could not resolve".
    expect(result.content[0].text).not.toMatch(/could not resolve/i);
    expect(addIndex).toHaveBeenCalledTimes(1);
    expect(refreshProvider).not.toHaveBeenCalled();
  });

  it('refresh-retries once on an object-resolution failure, then surfaces guidance + bridge message', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValue(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => {
      throw new Error("Bridge error [NotFound]: Table 'ContosoRentEquipmentTable' not found");
    });
    const refreshProvider = vi.fn(async () => ({ refreshed: true, elapsedMs: 1 }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addIndex, refreshProvider };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBe(true);
    // Resolution failure: retried exactly once (2 attempts), refresh attempted.
    expect(addIndex).toHaveBeenCalledTimes(2);
    expect(refreshProvider).toHaveBeenCalledTimes(1);
    // Keeps the actionable same-session guidance AND shows what the bridge reported.
    expect(result.content[0].text).toMatch(/could not resolve/i);
    expect(result.content[0].text).toMatch(/Bridge reported:/);
    expect(result.content[0].text).toMatch(/not found/i);
  });

  it('derives objectName from filePath when objectName is omitted', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addIndex, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        // objectName intentionally omitted — must be derived from filePath basename
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addIndex).toHaveBeenCalledTimes(1);
    expect(addIndex.mock.calls[0][0]).toBe('ContosoRentEquipmentTable');
  });

  it('errors clearly when both objectName and filePath are omitted', async () => {
    const result = await modifyD365FileTool(
      req('modify_d365fo_file', { objectType: 'table', operation: 'add-index', indexName: 'X', indexFields: [{ fieldName: 'Y' }] }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/objectName|filePath/);
  });

  it('add-method accepts multiple methods (no single-method rejection)', async () => {
    const twoMethods =
      `public int lastLineNum()\n{\n    return 0;\n}\n\n` +
      `public AmountCur calcLineAmount()\n{\n    return this.Qty * this.Price;\n}`;
    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentAgreementLine',
        operation: 'add-method',
        methodName: 'lastLineNum',
        sourceCode: twoMethods,
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentAgreementLine.xml',
      }),
      ctx,
    );
    // Multiple methods are now split and added one at a time — the old single-method
    // guard no longer fires (this env has no bridge, so it fails later at the bridge).
    expect(result.content[0].text).not.toMatch(/exactly ONE method|method bodies were detected/i);
  });

  it('splitTopLevelMethodBodies splits multiple methods, preserving each body and doc comments', () => {
    const src =
      `/// <summary>first</summary>\npublic int lastLineNum()\n{\n    if (x) { y(); }\n    return 0;\n}\n\n` +
      `public AmountCur calcLineAmount()\n{\n    return this.Qty * this.Price;\n}`;
    const parts = splitTopLevelMethodBodies(src);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain('lastLineNum');
    expect(parts[0]).toContain('first');           // leading doc comment retained
    expect(parts[0]).toContain('if (x) { y(); }');  // nested block kept with method 1
    expect(parts[1]).toContain('calcLineAmount');
    expect(parts[1]).not.toContain('lastLineNum');
    // A single method round-trips unchanged.
    expect(splitTopLevelMethodBodies(`public void run()\n{\n    a();\n}`)).toHaveLength(1);
  });

  it('countTopLevelMethodBodies counts methods, ignoring nested blocks/comments/strings', () => {
    const oneWithNesting =
      `public void run()\n{\n    if (this.x) { this.y(); }\n    while (a) { b(); }\n    str s = "a) { fake";\n}`;
    expect(countTopLevelMethodBodies(oneWithNesting)).toBe(1);
    // A CoC skeleton wraps the method in a class, so the method body is at depth 1,
    // not top-level → counts 0. That's intended: class-wrapped methods are validly
    // scoped, so the guard (reject > 1) never fires on them — it targets only BARE
    // multi-method payloads, which are what land outside the class scope.
    const cocSkeleton =
      `[ExtensionOf(classStr(NumberSeqApplicationModule))]\nfinal class Foo_Extension\n{\n    public void loadModule()\n    {\n        next loadModule();\n    }\n}`;
    expect(countTopLevelMethodBodies(cocSkeleton)).toBe(0);
    const two =
      `public int a()\n{\n    return 0;\n}\npublic int b()\n{\n    return 1;\n}`;
    expect(countTopLevelMethodBodies(two)).toBe(2);
  });

  // The splitter used to know only double-quoted strings, so the '{' in a
  // single-quoted string literal (e.g. '{4:') opened a block that never closed,
  // and every method after it was merged into the first one.
  it('splitTopLevelMethodBodies ignores braces in single-quoted, verbatim and escaped strings', () => {
    const src =
      `public int textBlockStart(str message)\n{\n    return strScan(message, '{4:', 1, strLen(message));\n}\n\n` +
      `public str closing()\n{\n    return '}';\n}\n\n` +
      `public str path()\n{\n    return @'C:\\temp\\{' + "\\"{";\n}\n\n` +
      `public void last()\n{\n}`;
    const parts = splitTopLevelMethodBodies(src);
    expect(parts.map(extractMethodNameFromSource)).toEqual(['textBlockStart', 'closing', 'path', 'last']);
    expect(parts[0]).toContain(`strScan(message, '{4:', 1, strLen(message));`);
    expect(countTopLevelMethodBodies(src)).toBe(4);
  });

  it('splitTopLevelMethodBodies keeps a leading block comment and handles a comment after the signature', () => {
    const src =
      `/* parses block 4 */\npublic int a() // see '{4:'\n{\n    return 0;\n}\n\n` +
      `public int b()\n{\n    return 1;\n}`;
    const parts = splitTopLevelMethodBodies(src);
    expect(parts).toHaveLength(2);
    expect(parts[0].startsWith('/* parses block 4 */')).toBe(true);
    expect(countTopLevelMethodBodies(src)).toBe(2);
  });

  // Passed before the lexer switch too; pins that the switch keeps it working.
  it('extractMethodNameFromSource skips a ( in a comment or in an attribute string', () => {
    expect(extractMethodNameFromSource(`// 'x(' in a comment\npublic void run()\n{\n}`)).toBe('run');
    expect(extractMethodNameFromSource(`[SysObsolete('use foo()')]\npublic void run()\n{\n}`)).toBe('run');
  });

  it('resolves an unprefixed objectName via the model prefix (RentEquipmentTable → ContosoRentEquipmentTable)', async () => {
    const fsMod = await import('fs/promises');
    const mc = await import('../../src/utils/modelClassifier');
    const origResolve = vi.mocked(mc.resolveObjectPrefix).getMockImplementation();
    const origApply = vi.mocked(mc.applyObjectPrefix).getMockImplementation();
    vi.mocked(mc.resolveObjectPrefix).mockReturnValue('Contoso');
    vi.mocked(mc.applyObjectPrefix).mockImplementation((n: string) =>
      n.toLowerCase().startsWith('contoso') ? n : `Contoso${n}`);
    // Only the PREFIXED file exists on disk; the bare name does not.
    (fsMod.access as any).mockImplementation(async (p: string) => {
      if (/ContosoRentEquipmentTable\.xml$/i.test(p)) return;
      if (/^[A-Za-z]:[\\/]?$/.test(p) || p === '/') return;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
    (fsMod.readFile as any).mockResolvedValue(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addIndex, refreshProvider: vi.fn() };

    try {
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', {
          objectType: 'table',
          objectName: 'RentEquipmentTable', // no Contoso prefix — must be auto-resolved
          operation: 'add-index',
          indexName: 'ContosoRentEquipmentIdx',
          indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
          modelName: 'Contoso',
        }),
        ctx,
      );
      expect(result.isError).toBeFalsy();
      // The bridge gets the prefixed name, derived from the resolved file basename.
      expect(addIndex.mock.calls[0][0]).toBe('ContosoRentEquipmentTable');
    } finally {
      if (origResolve) vi.mocked(mc.resolveObjectPrefix).mockImplementation(origResolve);
      if (origApply) vi.mocked(mc.applyObjectPrefix).mockImplementation(origApply);
    }
  });

  it('isUnresolvedObjectError distinguishes object resolution from content/member misses', () => {
    // Genuine object-resolution failures (retry-worthy)
    expect(isUnresolvedObjectError("Table 'ContosoRentEquipmentTable' not found")).toBe(true);
    expect(isUnresolvedObjectError("Form 'ContosoX' not found")).toBe(true);
    expect(isUnresolvedObjectError("Cannot determine model for existing object 'ContosoRentModule'")).toBe(true);
    expect(isUnresolvedObjectError('could not resolve table')).toBe(true);
    // Content / member misses (NOT object resolution — must not trigger retry/guidance)
    expect(isUnresolvedObjectError('Error in replaceCode: oldCode not found in ContosoRentEquipmentTable.classDeclaration')).toBe(false);
    expect(isUnresolvedObjectError("Index 'EquipmentIdx' not found on table 'ContosoRentEquipmentTable'")).toBe(false);
    expect(isUnresolvedObjectError('index already exists')).toBe(false);
    expect(isUnresolvedObjectError(undefined)).toBe(false);
  });

  it('extractMethodNameFromSource reads the name from the signature', () => {
    expect(extractMethodNameFromSource('public static ContosoRentParameters find(boolean _f = false)\n{\n}')).toBe('find');
    expect(extractMethodNameFromSource('/// <summary>x</summary>\npublic void run()\n{\n}')).toBe('run');
    expect(extractMethodNameFromSource('[ExtensionOf(classStr(Foo))]\nfinal class B\n{\n  public void loadModule() {}\n}')).toBe('loadModule');
    expect(extractMethodNameFromSource(undefined)).toBeNull();
  });

  it('add-method derives methodName from the source signature and decodes XML entities', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentParameters</Name></AxTable>`,
    );
    const addMethod = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addMethod, refreshProvider: vi.fn(), validateObject: vi.fn(async () => null) };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentParameters',
        operation: 'add-method',
        // methodName omitted on purpose; entity-escaped doc comment
        methodCode: '/// &lt;summary&gt;Finds the params.&lt;/summary&gt;\npublic static ContosoRentParameters find(boolean _forUpdate = false)\n{\n    ContosoRentParameters p;\n    return p;\n}',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentParameters.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addMethod).toHaveBeenCalledTimes(1);
    const [, , methodName, source] = addMethod.mock.calls[0];
    expect(methodName).toBe('find');                 // derived from signature
    expect(source).toContain('/// <summary>');       // entities decoded
    expect(source).not.toContain('&lt;');
  });

  it('add-method skips class/extension declaration block and adds the real methods', async () => {
    // Regression #4: agent passes classDeclaration + multiple method bodies in one sourceCode.
    // The class declaration block has no method signature ("final class Foo_Extension {}") so
    // extractMethodNameFromSource returns null for it. Previously this threw; now it is silently
    // skipped and only the actual methods are added.
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxClass><Name>ContosoRentAgreementTable_Extension</Name></AxClass>`,
    );
    const addMethod = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addMethod, refreshProvider: vi.fn(), validateObject: vi.fn(async () => null) };

    const classDecl = `[ExtensionOf(tableStr(ContosoRentAgreementTable))]\nfinal class ContosoRentAgreementTable_Extension\n{\n}`;
    const method1  = `public void validateStatus()\n{\n    // TODO\n}`;
    const method2  = `public void computeTotals()\n{\n    // TODO\n}`;

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentAgreementTable_Extension',
        operation: 'add-method',
        sourceCode: `${classDecl}\n\n${method1}\n\n${method2}`,
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxClass\\ContosoRentAgreementTable_Extension.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    // Class declaration block is skipped; only the 2 real methods are added.
    expect(addMethod).toHaveBeenCalledTimes(2);
    const names = addMethod.mock.calls.map((c: any[]) => c[2]);
    expect(names).toContain('validateStatus');
    expect(names).toContain('computeTotals');
  });

  it('replace-code returns bridge-required error when oldCode is not found (no bridge)', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxClass><Name>MyClass</Name><SourceCode>` +
      `<Declaration><![CDATA[public class MyClass {}]]></Declaration>` +
      `<Methods><Method><Name>run</Name><Source><![CDATA[public void run()\n{\n    ttsbegin;\n    ttscommit;\n}]]></Source></Method></Methods>` +
      `</SourceCode></AxClass>`,
    );

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'class',
        objectName: 'MyClass',
        operation: 'replace-code',
        methodName: 'run',
        oldCode: 'return false;',
        newCode: 'return true;',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxClass\\MyClass.xml',
      }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/bridge is not available/i);
  });

  it('add-index maps indexFields objects to a flat field-name string[] for the bridge', async () => {
    // Regression: indexFields is documented as [{fieldName, direction?}] but the bridge
    // expects a flat string[]. Without mapping, C# receives [{fieldName:…}] deserialized
    // as List<string> with null entries — silently creates an index with no fields.
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = {
      isReady: true,
      metadataAvailable: true,
      addIndex,
      validateObject: vi.fn(async () => null),
    };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        indexAllowDuplicates: false,
        indexAlternateKey: true,
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addIndex).toHaveBeenCalledTimes(1);
    const [tableName, indexName, fields, allowDuplicates, alternateKey] = addIndex.mock.calls[0];
    expect(tableName).toBe('ContosoRentEquipmentTable');
    expect(indexName).toBe('EquipmentIdx');
    // The critical assertion: a flat array of strings, not [{ fieldName }] objects.
    expect(fields).toEqual(['ContosoRentEquipmentId']);
    expect(allowDuplicates).toBe(false);
    expect(alternateKey).toBe(true);
  });

  it('add-relation maps relationConstraints {fieldName,relatedFieldName} to {field,relatedField}', async () => {
    // Regression: relationConstraints is documented as [{fieldName, relatedFieldName}] but the
    // C# WriteRelationConstraint deserializes {field, relatedField}. Without remapping, C# sees
    // null keys and silently writes a relation with empty constraints.
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addRelation = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = {
      isReady: true,
      metadataAvailable: true,
      addRelation,
      validateObject: vi.fn(async () => null),
    };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-relation',
        relationName: 'ContosoRentCategory',
        relatedTable: 'ContosoRentCategoryTable',
        relationConstraints: [{ fieldName: 'CategoryId', relatedFieldName: 'CategoryId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addRelation).toHaveBeenCalledTimes(1);
    const [, , , constraints] = addRelation.mock.calls[0];
    expect(constraints).toEqual([{ field: 'CategoryId', relatedField: 'CategoryId' }]);
  });

  it('modify-enum-value forwards enumValueNewName as a "name" property so the value can be RENAMED', async () => {
    // Regression: eval/corpus/runs/2026-07-07T05__L2-enum-modify-values__cb1b73d.json —
    // case instruction: "modify-enum-value to rename Closed to Completed, keeping its
    // numeric value 2". The tool had NO parameter to change an enum value's own Name —
    // only enumValueLabel (Label) and enumValueInt (Value) were ever forwarded, so a
    // "rename" request silently did nothing to the Name and the enum kept "Closed".
    // Confirmed both "Priority" and every other rename target is unreachable: the
    // handler's evProps dict never had a "name" key, and the C# bridge's
    // ModifyEnumValue switch (MetadataWriteService.cs) never had a "name" case either.
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxEnum><Name>ConDemoModStatus</Name></AxEnum>`,
    );

    const modifyEnumValue = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaEnumProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, modifyEnumValue, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'enum',
        objectName: 'ConDemoModStatus',
        operation: 'modify-enum-value',
        enumValueName: 'Closed',
        enumValueNewName: 'Completed',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxEnum\\ConDemoModStatus.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(modifyEnumValue).toHaveBeenCalledTimes(1);
    const [enumName, valueName, props] = modifyEnumValue.mock.calls[0];
    expect(enumName).toBe('ConDemoModStatus');
    expect(valueName).toBe('Closed'); // the EXISTING name, used to locate the value
    expect(props).toEqual({ name: 'Completed' });
  });

  it('modify-enum-value still forwards label/value without enumValueNewName (back-compat, unchanged)', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxEnum><Name>ConDemoModStatus</Name></AxEnum>`,
    );

    const modifyEnumValue = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaEnumProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, modifyEnumValue, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'enum',
        objectName: 'ConDemoModStatus',
        operation: 'modify-enum-value',
        enumValueName: 'Active',
        enumValueLabel: '@ConDemo:Active',
        enumValueInt: 1,
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxEnum\\ConDemoModStatus.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    const [, , props] = modifyEnumValue.mock.calls[0];
    expect(props).toEqual({ label: '@ConDemo:Active', value: '1' });
  });

  it('derives objectName from filePath when objectName is omitted', async () => {
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const addIndex = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addIndex, validateObject: vi.fn(async () => null) };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        // objectName intentionally omitted — must be derived from filePath basename
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addIndex).toHaveBeenCalledTimes(1);
    expect(addIndex.mock.calls[0][0]).toBe('ContosoRentEquipmentTable');
  });

  it('errors clearly when both objectName and filePath are omitted', async () => {
    const result = await modifyD365FileTool(
      req('modify_d365fo_file', { objectType: 'table', operation: 'add-index', indexName: 'X', indexFields: [{ fieldName: 'Y' }] }),
      ctx,
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/objectName|filePath/);
  });

  it('add-menu-item-to-menu falls back to XML when bridge fails (new menu not in bridge model)', async () => {
    // Regression: bridge throws NullRef for menus created this session because they
    // aren't in its startup-fixed metadata roots. The XML fallback must succeed.
    const fsMod = await import('fs/promises');
    const menuXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n` +
      `\t<Name>ContosoRentMenu</Name>\n` +
      `\t<Label>@TODO:LabelId</Label>\n` +
      `\t<Elements />\n` +
      `</AxMenu>`;
    // readFile is called twice: once to check for JSON metadata, once in the XML fallback.
    (fsMod.readFile as any).mockResolvedValue(menuXml);

    const addMenuItemToMenu = vi.fn(async () => {
      throw new Error('Object reference not set to an instance of an object');
    });
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addMenuItemToMenu, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'menu',
        objectName: 'ContosoRentMenu',
        operation: 'add-menu-item-to-menu',
        menuItemToAdd: 'ContosoRentEquipmentTable',
        menuItemToAddType: 'display',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxMenu\\ContosoRentMenu.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    // Bridge was attempted first (and failed), XML fallback wrote the file.
    expect(addMenuItemToMenu).toHaveBeenCalledTimes(1);
    const written = (fsMod.writeFile as any).mock.calls.find((c: any[]) =>
      c[0].includes('ContosoRentMenu.xml'),
    );
    expect(written).toBeDefined();
    const writtenContent: string = written[1];
    // An AxMenu's <Elements> holds AxMenuElement entries discriminated by i:type.
    // `AxMenuFunctionItem` (what this used to write) is not a type in the metadata
    // model — zero of the 73 shipped AxMenu files use it, so the element
    // deserialized into nothing: the 2026-07-21 eval sweep, finding #30.
    expect(writtenContent).toContain('<AxMenuElement xmlns="" i:type="AxMenuElementMenuItem">');
    expect(writtenContent).not.toContain('AxMenuFunctionItem');
    expect(writtenContent).toContain('<MenuItemName>ContosoRentEquipmentTable</MenuItemName>');
    expect(writtenContent).toContain('<MenuItemType>Display</MenuItemType>');
  });

  it('add-menu-item-to-menu on a menu-extension bypasses the bridge and writes the extension shape', async () => {
    // The C# AddMenuItemToMenu reads an AxMenu and cannot resolve "Base.Suffix"; the
    // AxMenu fallback would write a bare <AxMenuElement> into the extension. Neither runs.
    const fsMod = await import('fs/promises');
    const extXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxMenuExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n` +
      `\t<Name>ContosoMain.ContosoExtension</Name>\n` +
      `\t<Customizations />\n` +
      `\t<Elements />\n` +
      `\t<MenuElementModifications />\n` +
      `\t<PropertyModifications />\n` +
      `</AxMenuExtension>`;
    (fsMod.readFile as any).mockResolvedValue(extXml);

    const addMenuItemToMenu = vi.fn();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addMenuItemToMenu, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'menu-extension',
        objectName: 'ContosoMain.ContosoExtension',
        operation: 'add-menu-item-to-menu',
        menuItemToAdd: 'ContosoRentEquipmentTable',
        menuItemToAddType: 'action',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxMenuExtension\\ContosoMain.ContosoExtension.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(addMenuItemToMenu).not.toHaveBeenCalled();
    expect(result.content[0].text).not.toContain('IMetadataProvider');
    const written = (fsMod.writeFile as any).mock.calls.find((c: any[]) =>
      c[0].includes('ContosoMain.ContosoExtension.xml'),
    );
    expect(written).toBeDefined();
    const writtenContent: string = written[1];
    expect(writtenContent).toContain('<AxMenuExtensionElement xmlns="">');
    expect(writtenContent).toContain('i:type="AxMenuElementMenuItem"');
    expect(writtenContent).toContain('<MenuItemType>Action</MenuItemType>');
    expect(writtenContent).not.toContain('<AxMenuElement ');
  });

  it('moves an item of a menu-extension: remove-menu-element, then add-menu-item-to-menu', async () => {
    const fsMod = await import('fs/promises');
    let xml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxMenuExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n` +
      `\t<Name>ContosoMain.ContosoExtension</Name>\n\t<Customizations />\n\t<Elements>\n` +
      `\t\t<AxMenuExtensionElement xmlns="">\n\t\t\t<Parent>Setup</Parent>\n\t\t\t<MenuElement xmlns="" i:type="AxMenuElementMenuItem">\n` +
      `\t\t\t\t<Name>ContosoRentOrder</Name>\n\t\t\t\t<MenuItemName>ContosoRentOrder</MenuItemName>\n\t\t\t</MenuElement>\n\t\t</AxMenuExtensionElement>\n` +
      `\t</Elements>\n</AxMenuExtension>`;
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addMenuItemToMenu: vi.fn(), refreshProvider: vi.fn() };
    const modify = async (args: Record<string, string>) => {
      (fsMod.readFile as any).mockResolvedValue(xml);
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', {
          objectType: 'menu-extension',
          objectName: 'ContosoMain.ContosoExtension',
          filePath: path.join('K:\\PackagesLocalDirectory', 'MyPackage', 'MyModel', 'AxMenuExtension', 'ContosoMain.ContosoExtension.xml'),
          ...args,
        }),
        ctx,
      );
      const writes = (fsMod.writeFile as any).mock.calls.filter((c: any[]) => c[0].includes('ContosoMain.ContosoExtension.xml'));
      if (writes.length) xml = writes[writes.length - 1][1];
      return result;
    };

    const removed = await modify({ operation: 'remove-menu-element', menuElementName: 'ContosoRentOrder' });
    expect(removed.isError).toBeFalsy();
    expect(removed.content[0].text).toContain("Menu item 'ContosoRentOrder' (under submenu 'Setup') removed");
    expect(xml).toContain('<Elements />');
    expect(xml).toContain('<Customizations />');

    const added = await modify({ operation: 'add-menu-item-to-menu', menuItemToAdd: 'ContosoRentOrder' });
    expect(added.isError).toBeFalsy();
    // The name is free again, so the element is not named ContosoRentOrder1.
    expect(xml.match(/<Name>ContosoRentOrder<\/Name>/g)).toHaveLength(1);
    expect(xml).not.toContain('<Parent>');

    const missing = await modify({ operation: 'remove-menu-element' });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('menuElementName');
  });

  it('add-submenu on a menu-extension and an item into a submenu of a menu never call the bridge', async () => {
    // Neither has a C# op: MetadataWriteService adds no submenus, and its
    // AddMenuItemToMenu takes no parent. Both go straight to the XML writers.
    const fsMod = await import('fs/promises');
    const extXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxMenuExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n` +
      `\t<Name>ContosoMain.ContosoExtension</Name>\n\t<Customizations />\n\t<Elements />\n` +
      `\t<MenuElementModifications />\n\t<PropertyModifications />\n</AxMenuExtension>`;
    const menuXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n` +
      `\t<Name>ContosoRentMenu</Name>\n\t<Elements>\n` +
      `\t\t<AxMenuElement xmlns="" i:type="AxMenuElementSubMenu">\n\t\t\t<Name>ContosoSetup</Name>\n\t\t\t<Elements />\n\t\t</AxMenuElement>\n` +
      `\t</Elements>\n</AxMenu>`;
    const addMenuItemToMenu = vi.fn();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addMenuItemToMenu, refreshProvider: vi.fn() };

    (fsMod.readFile as any).mockResolvedValue(extXml);
    const sub = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'menu-extension',
        objectName: 'ContosoMain.ContosoExtension',
        operation: 'add-submenu',
        submenuName: 'ContosoRentals',
        submenuLabel: '@ContosoRental:Rentals',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxMenuExtension\\ContosoMain.ContosoExtension.xml',
      }),
      ctx,
    );
    expect(sub.isError).toBeFalsy();
    expect(sub.content[0].text).not.toContain('IMetadataProvider');
    const writtenExt = (fsMod.writeFile as any).mock.calls.find((c: any[]) => c[0].includes('ContosoMain.ContosoExtension.xml'));
    expect(writtenExt[1]).toContain('i:type="AxMenuElementSubMenu"');

    (fsMod.readFile as any).mockResolvedValue(menuXml);
    const item = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'menu',
        objectName: 'ContosoRentMenu',
        operation: 'add-menu-item-to-menu',
        menuItemToAdd: 'ContosoRentEquipmentTable',
        parentMenuElement: 'ContosoSetup',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxMenu\\ContosoRentMenu.xml',
      }),
      ctx,
    );
    expect(item.isError).toBeFalsy();
    expect(addMenuItemToMenu).not.toHaveBeenCalled();
    const writtenMenu = (fsMod.writeFile as any).mock.calls.find((c: any[]) => c[0].includes('ContosoRentMenu.xml'));
    expect(writtenMenu[1]).toMatch(/<Name>ContosoSetup<\/Name>\r?\n\t\t\t<Elements>\r?\n\t\t\t\t<AxMenuElement xmlns="" i:type="AxMenuElementMenuItem">/);
  });

  describe('query-extension', () => {
    // No C# op writes an AxQuerySimpleExtension: the three operations run from
    // write/ops/query/extension.ts, checked against the base query.
    const extPath = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxQuerySimpleExtension\\CustTableListPage.ContosoExtension.xml';
    const basePath = 'K:\\PackagesLocalDirectory\\ApplicationSuite\\Foundation\\AxQuery\\CustTableListPage.xml';
    const extXml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxQuerySimpleExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>CustTableListPage.ContosoExtension</Name>',
      '\t<DataSources />', '\t<Fields />', '\t<OrderByFields />', '\t<PropertyModifications />',
      '\t<RangeModifications />', '\t<Ranges />', '\t<Relations />', '\t<RootDataSources />',
      '</AxQuerySimpleExtension>',
    ].join('\r\n');
    const baseXml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxQuery xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="" i:type="AxQuerySimple">',
      '\t<Name>CustTableListPage</Name>',
      '\t<DataSources>',
      '\t\t<AxQuerySimpleRootDataSource>',
      '\t\t\t<Name>CustTable</Name>', '\t\t\t<Table>CustTable</Table>',
      '\t\t\t<DataSources />', '\t\t\t<DerivedDataSources />', '\t\t\t<Fields />', '\t\t\t<Ranges />',
      '\t\t</AxQuerySimpleRootDataSource>',
      '\t</DataSources>',
      '</AxQuery>',
    ].join('\r\n');

    const custTableXml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>CustTable</Name>',
      '\t<FieldGroups>', '\t\t<AxTableFieldGroup>', '\t\t\t<Name>Overview</Name>', '\t\t\t<Fields>',
      '\t\t\t\t<AxTableFieldGroupField><DataField>AccountNum</DataField></AxTableFieldGroupField>',
      '\t\t\t</Fields>', '\t\t</AxTableFieldGroup>', '\t</FieldGroups>',
      '\t<Fields>',
      '\t\t<AxTableField xmlns="" i:type="AxTableFieldString"><Name>AccountNum</Name></AxTableField>',
      '\t\t<AxTableField xmlns="" i:type="AxTableFieldString"><Name>CustGroup</Name></AxTableField>',
      '\t</Fields>',
      '</AxTable>',
    ].join('\r\n');
    const custTableExtXml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxTableExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>CustTable.ContosoExt</Name>',
      '\t<Fields>',
      '\t\t<AxTableField xmlns="" i:type="AxTableFieldString"><Name>ContosoRentCode</Name></AxTableField>',
      '\t</Fields>',
      '</AxTableExtension>',
    ].join('\r\n');

    /** Where the base query is: in the index (default), only in a package folder, or nowhere. */
    type BaseAt = 'index' | 'package-folder' | 'nowhere';

    async function modify(args: Record<string, unknown>, baseAt: BaseAt = 'index') {
      const fsMod = await import('fs/promises');
      const { resetPackageFolderCache } = await import('../../src/utils/objectFileLookup');
      resetPackageFolderCache();
      (fsMod.writeFile as any).mockClear();
      const model = 'K:\\PackagesLocalDirectory\\ApplicationSuite\\Foundation';
      (fsMod.readFile as any).mockImplementation(async (p: string) => {
        const at = p.replace(/\//g, '\\');
        if (at.includes('AxQuerySimpleExtension')) return extXml;
        if (baseAt !== 'nowhere' && at === basePath) return baseXml;
        if (baseAt === 'package-folder' && at === `${model}\\AxTable\\CustTable.xml`) return custTableXml;
        if (baseAt === 'package-folder' && at === `${model}\\AxTableExtension\\CustTable.ContosoExt.xml`) return custTableExtXml;
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      });
      // One package folder, ApplicationSuite\Foundation, holding the base query, the
      // table of its root data source and an extension of that table.
      const dir = (name: string) => ({ name, isDirectory: () => true, isSymbolicLink: () => false });
      (fsMod.readdir as any).mockImplementation(async (p: string) => {
        if (baseAt !== 'package-folder') return [];
        const at = p.replace(/\//g, '\\');
        if (at === 'K:\\PackagesLocalDirectory') return [dir('ApplicationSuite')];
        if (at === 'K:\\PackagesLocalDirectory\\ApplicationSuite') return [dir('Foundation')];
        if (at === `${model}\\AxQuery`) return ['CustTableListPage.xml'];
        if (at === `${model}\\AxTable`) return ['CustTable.xml'];
        if (at === `${model}\\AxTableExtension`) return ['CustTable.ContosoExt.xml'];
        return [];
      });
      (ctx.symbolIndex as any).db.stmt.get.mockImplementation((type: string, name: string) =>
        baseAt === 'index' && type === 'query' && name === 'CustTableListPage' ? { file_path: basePath } : undefined);
      const bridge = { isReady: true, metadataAvailable: true, addDataSource: vi.fn(), refreshProvider: vi.fn() };
      (ctx as any).bridge = bridge;
      const result = await modifyD365FileTool(req('modify_d365fo_file', {
        objectType: 'query-extension', objectName: 'CustTableListPage.ContosoExtension', filePath: extPath, ...args,
      }), ctx);
      const write = (fsMod.writeFile as any).mock.calls.find((c: any[]) => c[0].includes('CustTableListPage.ContosoExtension.xml'));
      return { result, bridge, written: write?.[1] as string | undefined };
    }

    it('create writes the empty extension into AxQuerySimpleExtension under the dot-notation name', async () => {
      const result = await handleCreateD365File(req('create_d365fo_file', {
        objectType: 'query-extension',
        objectName: 'CustTableListPage',
        modelName: 'Contoso',
        packageName: 'Contoso',
        packagePath: 'K:\\PackagesLocalDirectory',
        addToProject: false,
      }));
      expect((result as any).isError).not.toBe(true);
      const fsMod = await import('fs/promises');
      const write = (fsMod.writeFile as any).mock.calls.find((c: any[]) => /AxQuerySimpleExtension[\\/]CustTableListPage\.[^\\/]*\.xml/.test(c[0]));
      expect(write).toBeDefined();
      expect(write[1]).toContain('<AxQuerySimpleExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
      expect(write[1]).toContain('\t<Fields />\r\n\t<OrderByFields />\r\n\t<PropertyModifications />');
    });

    it('add-data-source joins a data source to the base root without the bridge', async () => {
      const { result, bridge, written } = await modify({
        operation: 'add-data-source', dataSourceName: 'CustTrans', dataSourceTable: 'CustTrans',
        linkType: 'OuterJoin', useRelations: true,
      });
      expect(result.isError, result.content[0].text).toBeFalsy();
      expect(bridge.addDataSource).not.toHaveBeenCalled();
      expect(result.content[0].text).toContain("joined to 'CustTable'");
      expect(result.content[0].text).not.toContain('could not be read');
      expect(written).toContain('\t\t<AxQueryExtensionEmbeddedDataSource>\r\n\t\t\t<Parent>CustTable</Parent>');
      expect(written).toContain('<JoinMode>OuterJoin</JoinMode>\r\n\t\t\t\t<UseRelations>Yes</UseRelations>');
    });

    it('add-query-field and add-query-range write root entries with their Parent', async () => {
      const field = await modify({ operation: 'add-query-field', dataSource: 'CustTable', fieldName: 'CustGroup' });
      expect(field.result.isError).toBeFalsy();
      expect(field.written).toContain('<AxQueryExtensionQueryDataSourceField>\r\n\t\t\t<Parent>CustTable</Parent>');

      const range = await modify({ operation: 'add-query-range', dataSourceName: 'CustTable', rangeField: 'CustGroup' });
      expect(range.result.isError).toBeFalsy();
      expect(range.written).toContain('<AxQueryExtensionQueryDataSourceRange>\r\n\t\t\t<Parent>CustTable</Parent>');
      expect(range.written).not.toContain('<Value>');
    });

    it('refuses a data source the base query does not have, and form-only parameters, writing nothing', async () => {
      const unknown = await modify({ operation: 'add-query-field', dataSource: 'VendTable', fieldName: 'AccountNum' });
      expect(unknown.result.isError).toBe(true);
      expect(unknown.result.content[0].text).toContain('base query: CustTable');
      expect(unknown.written).toBeUndefined();

      const form = await modify({
        operation: 'add-data-source', dataSourceName: 'CustTrans', dataSourceTable: 'CustTrans', useRelations: true, insertIfEmpty: false,
      });
      expect(form.result.isError).toBe(true);
      expect(form.written).toBeUndefined();
    });

    it('reads a base query the index does not know from a package folder, and checks against it', async () => {
      // Regression: with an empty index only the configured model was searched, so a
      // shipped base query was never read and any data source name was written.
      const ok = await modify({ operation: 'add-query-field', dataSource: 'CustTable', fieldName: 'CustGroup' }, 'package-folder');
      expect(ok.result.isError, ok.result.content[0].text).toBeFalsy();
      expect(ok.written).toContain('<Parent>CustTable</Parent>');

      const unknown = await modify({ operation: 'add-query-field', dataSource: 'NoSuchDs', fieldName: 'Name' }, 'package-folder');
      expect(unknown.result.isError).toBe(true);
      expect(unknown.result.content[0].text).toContain('base query: CustTable');
      expect(unknown.written).toBeUndefined();
    });

    it('checks fields against the table XML and its extensions when the index lists no columns', async () => {
      // Regression: an index that cannot judge the table let any field name through.
      for (const [fieldName, ok] of [
        ['CustGroup', true], ['ContosoRentCode', true], ['RecId', true], ['NoSuchField', false],
      ] as const) {
        const { result, written } = await modify({ operation: 'add-query-field', dataSource: 'CustTable', fieldName }, 'package-folder');
        expect(!result.isError, `${fieldName}: ${result.content[0].text}`).toBe(ok);
        if (!ok) {
          expect(result.content[0].text).toContain("'NoSuchField' is not a field of 'CustTable'");
          expect(written).toBeUndefined();
        }
      }
      const range = await modify({ operation: 'add-query-range', dataSourceName: 'CustTable', rangeField: 'NoSuchField' }, 'package-folder');
      expect(range.result.isError).toBe(true);
      // A field group's <Fields> (DataField entries) is not the table's field list.
      const group = await modify({ operation: 'add-query-field', dataSource: 'CustTable', fieldName: 'Overview' }, 'package-folder');
      expect(group.result.isError).toBe(true);
    });

    it('refuses every operation when the base query is found nowhere, writing nothing', async () => {
      for (const args of [
        { operation: 'add-query-field', dataSource: 'CustTable', fieldName: 'CustGroup' },
        { operation: 'add-query-range', dataSourceName: 'CustTable', rangeField: 'CustGroup' },
        { operation: 'add-data-source', dataSourceName: 'CustTrans', dataSourceTable: 'CustTrans', useRelations: true },
      ]) {
        const { result, written } = await modify(args, 'nowhere');
        expect(result.isError, args.operation).toBe(true);
        expect(result.content[0].text).toContain("base query 'CustTableListPage' was found neither in the index nor in any package folder");
        expect(written).toBeUndefined();
      }
    });
  });

  it('wrap-controls and move-control on a form go to the XML writer, and refuse a form extension', async () => {
    const fsMod = await import('fs/promises');
    const formXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>ContosoRent</Name>\n\t<Design>\n\t\t<Controls xmlns="">\n` +
      `\t\t\t<AxFormControl xmlns=""\n\t\t\t\ti:type="AxFormStringControl">\n\t\t\t\t<Name>RentId</Name>\n\t\t\t\t<Type>String</Type>\n\t\t\t</AxFormControl>\n` +
      `\t\t\t<AxFormControl xmlns=""\n\t\t\t\ti:type="AxFormGridControl">\n\t\t\t\t<Name>Lines</Name>\n\t\t\t\t<Type>Grid</Type>\n\t\t\t\t<Controls />\n\t\t\t</AxFormControl>\n` +
      `\t\t</Controls>\n\t</Design>\n</AxForm>`;
    const addControl = vi.fn();
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl, refreshProvider: vi.fn() };
    (fsMod.readFile as any).mockResolvedValue(formXml);
    const filePath = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxForm\\ContosoRent.xml';

    const wrap = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form', objectName: 'ContosoRent', operation: 'wrap-controls', filePath,
        controlNames: ['RentId'], containerName: 'HeaderGroup', containerPattern: 'FieldsFieldGroups',
        containerCaption: '@ContosoRental:Header',
      }),
      ctx,
    );
    expect(wrap.isError, wrap.content[0].text).toBeFalsy();
    expect(wrap.content[0].text).toContain('wrapped "RentId" in new Group "HeaderGroup"');
    const written = (fsMod.writeFile as any).mock.calls.find((c: any[]) => c[0].includes('ContosoRent.xml'));
    expect(written[1]).toMatch(/<Name>HeaderGroup<\/Name>\r\n\t\t\t\t<Pattern>FieldsFieldGroups<\/Pattern>/);

    const move = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form', objectName: 'ContosoRent', operation: 'move-control', filePath,
        controlName: 'RentId', parentControl: 'Lines',
      }),
      ctx,
    );
    expect(move.isError, move.content[0].text).toBeFalsy();
    expect(move.content[0].text).toContain('moved "RentId" from "Design" to "Lines"');
    expect(addControl).not.toHaveBeenCalled();

    const ext = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form-extension', objectName: 'ContosoRent.MyExt', operation: 'move-control',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\ContosoRent.MyExt.xml',
        controlName: 'RentId', parentControl: 'Lines',
      }),
      ctx,
    );
    expect(ext.isError).toBe(true);
  });

  it('add-control on a form-extension bypasses the bridge and writes the XML directly', async () => {
    // The C# AddControl reads _provider.Forms.Read(name), which never resolves a form
    // EXTENSION ("Base.Suffix") — those live in FormExtensions. The call cannot succeed,
    // so it is not made at all and the XML writer produces the control element.
    const fsMod = await import('fs/promises');
    const extXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>ContosoRentConfiguration.MyExt</Name>\n` +
      `\t<ControlModifications />\n` +
      `\t<Controls />\n` +
      `\t<DataSourceModifications />\n` +
      `\t<PropertyModifications />\n` +
      `</AxFormExtension>`;
    (fsMod.readFile as any).mockResolvedValue(extXml);

    const addControl = vi.fn(async () => {
      throw new Error("Form 'ContosoRentConfiguration.MyExt' not found");
    });
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form-extension',
        objectName: 'ContosoRentConfiguration.MyExt',
        operation: 'add-control',
        controlName: 'ContosoPaymentReference',
        parentControl: 'DetailsPropertiesFastTabPage',
        controlType: 'String',
        controlDataSource: 'ContosoRentRule',
        controlDataField: 'ContosoPaymentReference',
        controlLabel: '@ContosoLabels:PaymentReference',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\ContosoRentConfiguration.MyExt.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    // Not attempted: a doomed bridge call costs a round trip and logs a bridge error.
    expect(addControl).not.toHaveBeenCalled();
    const written = (fsMod.writeFile as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('ContosoRentConfiguration.MyExt.xml'),
    );
    expect(written).toBeDefined();
    const writtenContent: string = written[1];
    // Must match the SDK-serialized shape: <AxFormExtensionControl xmlns=""> wrapping
    // an empty-namespace <FormControl i:type="…"> with a <Parent> reference.
    expect(writtenContent).toContain('<AxFormExtensionControl xmlns="">');
    expect(writtenContent).toContain('<FormControl xmlns="" i:type="AxFormStringControl">');
    expect(writtenContent).toContain('<Type>String</Type>');
    expect(writtenContent).toContain('<Parent>DetailsPropertiesFastTabPage</Parent>');
    expect(writtenContent).toContain('ContosoPaymentReference');
    expect(writtenContent).toContain('<DataSource>ContosoRentRule</DataSource>');
    // Must NOT use the malformed AxFormControlExtension/ParentControlName shape.
    expect(writtenContent).not.toContain('<AxFormControlExtension>');
    expect(writtenContent).not.toContain('ParentControlName');
  });

  describe('form-extension control operations through the handler', () => {
    const EXT_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\PurchOrder.MyExt.xml';
    const EMPTY_EXT =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>PurchOrder.MyExt</Name>\n` +
      `\t<ControlModifications />\n` +
      `\t<Controls />\n` +
      `\t<DataSourceModifications />\n` +
      `\t<PropertyModifications />\n` +
      `</AxFormExtension>`;

    async function run(xml: string, args: Record<string, unknown>) {
      const fsMod = await import('fs/promises');
      (fsMod.readFile as any).mockResolvedValue(xml);
      (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl: vi.fn(), refreshProvider: vi.fn() };
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', { objectType: 'form-extension', objectName: 'PurchOrder.MyExt', filePath: EXT_PATH, ...args }),
        ctx,
      );
      const written = (fsMod.writeFile as any).mock.calls.filter((c: any[]) => String(c[0]).includes('PurchOrder.MyExt'));
      return { result, written, text: result.content[0].text as string };
    }

    it('add-control TabPage creates the page, its group and the bound field from controlChildren', async () => {
      const { result, written } = await run(EMPTY_EXT, {
        operation: 'add-control',
        controlName: 'MyExtraTab',
        parentControl: 'TabHeader',
        controlType: 'TabPage',
        controlLabel: '@MyModel:ExtraTab',
        controlChildren: [{
          controlName: 'MyExtraGroup', controlType: 'Group',
          controlChildren: [{ controlName: 'MyExtraField', controlType: 'String', controlDataSource: 'PurchTable', controlDataField: 'MyExtra' }],
        }],
      });
      expect(result.isError).toBeFalsy();
      const xml: string = written.at(-1)[1];
      expect(xml).toContain('i:type="AxFormTabPageControl"');
      expect(xml).toContain('<Pattern>FieldsFieldGroups</Pattern>');
      expect(xml).toContain('<PatternVersion>1.1</PatternVersion>');
      expect(xml).toContain('<Name>MyExtraTabExtension</Name>');
      expect(xml).toContain('<Name>MyExtraGroup</Name>');
      expect(xml).toContain('<DataField>MyExtra</DataField>');
      expect(xml).toContain('<Parent>TabHeader</Parent>');
    });

    it('add-control refuses controlChildren on a plain form instead of dropping them', async () => {
      const fsMod = await import('fs/promises');
      (fsMod.readFile as any).mockResolvedValue(`<AxForm><Name>MyForm</Name><Design><Controls /></Design></AxForm>`);
      (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl: vi.fn(), refreshProvider: vi.fn() };
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', {
          objectType: 'form', objectName: 'MyForm', operation: 'add-control', controlName: 'A', parentControl: 'Design',
          controlType: 'Group', controlChildren: [{ controlName: 'B' }],
          filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxForm\\MyForm.xml',
        }),
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('form-extension');
    });

    it('rename-control renames the control, wrapper and references in the extension', async () => {
      const ext = EMPTY_EXT.replace('\t<Controls />',
        `\t<Controls>\n\t\t<AxFormExtensionControl xmlns="">\n\t\t\t<Name>FormExtensionControlab12cd34e</Name>\n` +
        `\t\t\t<FormControl xmlns="" i:type="AxFormGroupControl">\n\t\t\t\t<Name>FormGroupControl1</Name>\n\t\t\t\t<Type>Group</Type>\n` +
        `\t\t\t\t<FormControlExtension i:nil="true" />\n\t\t\t</FormControl>\n\t\t\t<Parent>TabHeader</Parent>\n\t\t</AxFormExtensionControl>\n\t</Controls>`);
      const { result, written, text } = await run(ext, {
        operation: 'rename-control', controlName: 'FormGroupControl1', newControlName: 'MyDeliveryGroup',
      });
      expect(result.isError).toBeFalsy();
      expect(text).toContain("renamed control 'FormGroupControl1' to 'MyDeliveryGroup'");
      const xml: string = written.at(-1)[1];
      expect(xml).toContain('<Name>MyDeliveryGroup</Name>');
      expect(xml).toContain('<Name>MyDeliveryGroupExtension</Name>');
      expect(xml).not.toContain('FormGroupControl1');
    });

    it('rename-control on a plain form says what to do instead', async () => {
      const fsMod = await import('fs/promises');
      (fsMod.readFile as any).mockResolvedValue(`<AxForm><Name>MyForm</Name><Design><Controls /></Design></AxForm>`);
      (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl: vi.fn(), refreshProvider: vi.fn() };
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', {
          objectType: 'form', objectName: 'MyForm', operation: 'rename-control', controlName: 'A', newControlName: 'B',
          filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxForm\\MyForm.xml',
        }),
        ctx,
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('remove-control, then add-control');
    });

    it('remove-field-from-field-group takes a field out of a base-group extension entry', async () => {
      const fsMod = await import('fs/promises');
      const tableExt =
        `<?xml version="1.0" encoding="utf-8"?>\n<AxTableExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
        `\t<Name>PurchTable.MyExt</Name>\n\t<FieldGroupExtensions>\n\t\t<AxTableFieldGroupExtension>\n\t\t\t<Name>Delivery</Name>\n` +
        `\t\t\t<Fields>\n\t\t\t\t<AxTableFieldGroupField>\n\t\t\t\t\t<DataField>MyExtra</DataField>\n\t\t\t\t</AxTableFieldGroupField>\n` +
        `\t\t\t</Fields>\n\t\t</AxTableFieldGroupExtension>\n\t</FieldGroupExtensions>\n\t<FieldGroups />\n\t<Fields />\n</AxTableExtension>`;
      (fsMod.readFile as any).mockResolvedValue(tableExt);
      (ctx as any).bridge = { isReady: true, metadataAvailable: true, refreshProvider: vi.fn() };
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', {
          objectType: 'table-extension', objectName: 'PurchTable.MyExt', operation: 'remove-field-from-field-group',
          fieldGroupName: 'Delivery', fieldName: 'MyExtra',
          filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTableExtension\\PurchTable.MyExt.xml',
        }),
        ctx,
      );
      expect(result.isError).toBeFalsy();
      const written = (fsMod.writeFile as any).mock.calls.filter((c: any[]) => String(c[0]).includes('PurchTable.MyExt'));
      const xml: string = written.at(-1)[1];
      expect(xml).toContain('<FieldGroupExtensions />');
      expect(xml).not.toContain('AxTableFieldGroupExtension');
      expect(result.content[0].text).toContain('whole entry was removed');
    });
  });

  describe('modify-property on a control the document defines', () => {
    const FORM_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxForm\\MyForm.xml';
    const FORM =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxForm xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>MyForm</Name>\n` +
      `\t<Design>\n` +
      `\t\t<Controls xmlns="">\n` +
      `\t\t\t<AxFormControl xmlns=""\n\t\t\t\ti:type="AxFormMenuFunctionButtonControl">\n` +
      `\t\t\t\t<Name>PostButton</Name>\n` +
      `\t\t\t\t<Type>MenuFunctionButton</Type>\n` +
      `\t\t\t\t<FormControlExtension\n\t\t\t\t\ti:nil="true" />\n` +
      `\t\t\t\t<MenuItemName>MyPostAction</MenuItemName>\n` +
      `\t\t\t\t<MenuItemType>Action</MenuItemType>\n` +
      `\t\t\t</AxFormControl>\n` +
      `\t\t</Controls>\n` +
      `\t</Design>\n` +
      `</AxForm>`;

    async function modify(objectType: string, objectName: string, filePath: string, xml: string, extra: Record<string, unknown>) {
      const fsMod = await import('fs/promises');
      (fsMod.readFile as any).mockResolvedValue(xml);
      const setProperty = vi.fn(async () => ({ success: false, message: 'not supported for forms' }));
      (ctx as any).bridge = { isReady: true, metadataAvailable: true, setProperty, refreshProvider: vi.fn() };
      const result = await modifyD365FileTool(
        req('modify_d365fo_file', { objectType, objectName, operation: 'modify-property', filePath, ...extra }),
        ctx,
      );
      const written = (fsMod.writeFile as any).mock.calls.filter((c: any[]) => String(c[0]).includes(objectName));
      return { result, setProperty, written };
    }

    it('sets NeedsRecord on a button of an AxForm, in element order, without the bridge', async () => {
      const { result, setProperty, written } = await modify('form', 'MyForm', FORM_PATH, FORM, {
        controlName: 'PostButton', propertyPath: 'NeedsRecord', propertyValue: 'Yes',
      });
      expect(result.isError).toBeFalsy();
      expect(setProperty).not.toHaveBeenCalled();
      expect(written.length).toBeGreaterThan(0);
      const xml: string = written.at(-1)[1];
      expect(xml.replace(/\r\n/g, '\n')).toContain(
        '<MenuItemType>Action</MenuItemType>\n\t\t\t\t<NeedsRecord>Yes</NeedsRecord>',
      );
      expect(result.content[0].text).toContain('PostButton.NeedsRecord');
    });

    it('accepts the dotted spelling on a form too', async () => {
      const { result, written } = await modify('form', 'MyForm', FORM_PATH, FORM, {
        propertyPath: 'PostButton.MultiSelect', propertyValue: 'Yes',
      });
      expect(result.isError).toBeFalsy();
      expect(written.at(-1)[1]).toContain('<MultiSelect>Yes</MultiSelect>');
    });

    it('refuses an unknown controlName on a form instead of writing a Design property', async () => {
      const { result, written } = await modify('form', 'MyForm', FORM_PATH, FORM, {
        controlName: 'NoSuchButton', propertyPath: 'NeedsRecord', propertyValue: 'Yes',
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("no control named 'NoSuchButton'");
      expect(written).toHaveLength(0);
    });

    it('refuses a dotted path naming a control the form does not have, instead of setting the form caption', async () => {
      // The Design writer keeps only the last segment: "PostButon.Caption" used to set
      // the form's own Caption and report ✅.
      for (const propertyPath of ['PostButon.Caption', 'PostButon.Caption.Text']) {
        const { result, written } = await modify('form', 'MyForm', FORM_PATH, FORM, { propertyPath, propertyValue: 'Post now' });
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain("no control named 'PostButon'");
        expect(written).toHaveLength(0);
      }
    });

    it('a value already set is a skip, and writes nothing', async () => {
      // The backup side of a no-op is in modifyArgNormalization.test.ts, which pins
      // the "outside git" answer this file inherits from wherever the suite runs.
      const { result, written } = await modify('form', 'MyForm', FORM_PATH, FORM, {
        controlName: 'PostButton', propertyPath: 'MenuItemName', propertyValue: 'MyPostAction',
      });
      expect(result.isError).toBeFalsy();
      expect(written).toHaveLength(0);
      const text = String(result.content[0].text);
      expect(text).toContain('SKIPPED, nothing was written');
      expect(text).not.toContain('kept a copy of the original');
    });

    it('still sets a Design property through the dotted Design spelling', async () => {
      const { result, written } = await modify('form', 'MyForm', FORM_PATH, FORM, {
        propertyPath: 'Design.Caption', propertyValue: 'Post now',
      });
      expect(result.isError).toBeFalsy();
      expect(written.at(-1)[1].replace(/\r\n/g, '\n')).toContain('<Design>\n\t\t<Caption xmlns="">Post now</Caption>');
    });

    it('writes on a control a form extension ADDS, not in <ControlModifications>', async () => {
      const ext =
        `<?xml version="1.0" encoding="utf-8"?>\n` +
        `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
        `\t<Name>CustTable.MyExt</Name>\n` +
        `\t<ControlModifications />\n` +
        `\t<Controls>\n` +
        `\t\t<AxFormExtensionControl xmlns="">\n` +
        `\t\t\t<Name>FormExtensionControl1</Name>\n` +
        `\t\t\t<FormControl xmlns=""\n\t\t\t\ti:type="AxFormMenuFunctionButtonControl">\n` +
        `\t\t\t\t<Name>MyExtButton</Name>\n` +
        `\t\t\t\t<Type>MenuFunctionButton</Type>\n` +
        `\t\t\t\t<FormControlExtension\n\t\t\t\t\ti:nil="true" />\n` +
        `\t\t\t</FormControl>\n` +
        `\t\t\t<Parent>ButtonGroup</Parent>\n` +
        `\t\t</AxFormExtensionControl>\n` +
        `\t</Controls>\n` +
        `</AxFormExtension>`;
      const { result, written } = await modify(
        'form-extension', 'CustTable.MyExt',
        'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\CustTable.MyExt.xml', ext,
        { controlName: 'MyExtButton', propertyPath: 'MenuItemName', propertyValue: 'MyAction' },
      );
      expect(result.isError).toBeFalsy();
      const xml: string = written.at(-1)[1];
      expect(xml.replace(/\r\n/g, '\n')).toContain(
        '<FormControlExtension\n\t\t\t\t\ti:nil="true" />\n\t\t\t\t<MenuItemName>MyAction</MenuItemName>',
      );
      expect(xml).toContain('<ControlModifications />');
    });
  });

  it('add-control maps controlType to the matching AxForm*Control element (Integer → AxFormIntegerControl)', async () => {
    const fsMod = await import('fs/promises');
    const extXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>SomeForm.MyExt</Name>\n` +
      `\t<Controls />\n` +
      `</AxFormExtension>`;
    (fsMod.readFile as any).mockResolvedValue(extXml);

    const addControl = vi.fn(async () => ({ success: false }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form-extension',
        objectName: 'SomeForm.MyExt',
        operation: 'add-control',
        controlName: 'MyCount',
        parentControl: 'TabGeneral',
        controlType: 'Integer',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\SomeForm.MyExt.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    const written = (fsMod.writeFile as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('SomeForm.MyExt.xml'),
    );
    expect(written).toBeDefined();
    expect(written[1]).toContain('<FormControl xmlns="" i:type="AxFormIntegerControl">');
    expect(written[1]).toContain('<Type>Integer</Type>');
  });

  it.each([
    ['Button', 'AxFormButtonControl'],
    ['CommandButton', 'AxFormCommandButtonControl'],
    ['MenuFunctionButton', 'AxFormMenuFunctionButtonControl'],
  ])('add-control writes a %s with its caption in <Text> (#1047)', async (controlType, iType) => {
    // #1047: a button added to PurchTable rendered blank. The caption went to
    // <Label>, which no button type has, and CommandButton/MenuFunctionButton
    // were not mapped at all — they were written as String controls.
    const fsMod = await import('fs/promises');
    const extXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>PurchTable.MyExt</Name>\n` +
      `\t<Controls />\n` +
      `</AxFormExtension>`;
    (fsMod.readFile as any).mockResolvedValue(extXml);
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl: vi.fn(), refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form-extension',
        objectName: 'PurchTable.MyExt',
        operation: 'add-control',
        controlName: 'HelloWorldButton',
        parentControl: 'ButtonHeaderPurchaseOrder',
        controlType,
        controlLabel: '@MyModel:HelloWorld',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\PurchTable.MyExt.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    // Last matching write: the it.each cases share the writeFile mock's history.
    const written = (fsMod.writeFile as any).mock.calls.filter((c: any[]) =>
      String(c[0]).includes('PurchTable.MyExt.xml'),
    ).at(-1);
    expect(written).toBeDefined();
    expect(written[1]).toContain(`<FormControl xmlns="" i:type="${iType}">`);
    expect(written[1]).toContain(`<Type>${controlType}</Type>`);
    expect(written[1]).toContain('<Text>@MyModel:HelloWorld</Text>');
    expect(written[1]).not.toContain('<Label>');
  });

  it('add-control infers a non-String controlType from controlDataField when the caller omits controlType', async () => {
    // Regression (eval scenario 1 — Equipment Rental): the tool never exposes a
    // `controlType` input at all (not in the Zod schema), so every real caller omits
    // it — modifyD365File.ts used to hard-default to the literal string "String"
    // unconditionally, so EVERY control (Real/Date/Enum/...) was created as a plain
    // string edit control regardless of the bound field's actual type. Combined with
    // a separate C# bridge bug (AxFormControl{Type} vs the real AxForm{Type}Control
    // naming), add-control was reported completely non-functional across multiple
    // eval runs. This asserts the TS side now infers a real type via the field-name
    // heuristic (heuristicEdtBaseType) instead of always guessing "String" — using
    // the exact field name ("DailyRate") from the reproducing scenario.
    const fsMod = await import('fs/promises');
    const extXml =
      `<?xml version="1.0" encoding="utf-8"?>\n` +
      `<AxFormExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V6">\n` +
      `\t<Name>RentAgreementForm.MyExt</Name>\n` +
      `\t<Controls />\n` +
      `</AxFormExtension>`;
    (fsMod.readFile as any).mockResolvedValue(extXml);

    const addControl = vi.fn(async () => ({ success: false }));
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, addControl, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'form-extension',
        objectName: 'RentAgreementForm.MyExt',
        operation: 'add-control',
        controlName: 'Line_DailyRate',
        parentControl: 'LinesGrid',
        // No controlType — the tool must infer one from controlDataField.
        controlDataSource: 'AC_RentAgreementLine',
        controlDataField: 'DailyRate',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxFormExtension\\RentAgreementForm.MyExt.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    // Inference must reach the writer: the emitted element carries Real, not String.
    expect(addControl).not.toHaveBeenCalled();
    const written = (fsMod.writeFile as any).mock.calls.find((c: any[]) =>
      String(c[0]).includes('RentAgreementForm.MyExt.xml'),
    );
    expect(written).toBeDefined();
    expect(written[1]).toContain('<FormControl xmlns="" i:type="AxFormRealControl">');
    expect(written[1]).toContain('<Type>Real</Type>');
  });

  it('replace-code "oldCode not found" error includes a tip to use get_object_info or add-method', async () => {
    const fsMod = await import('fs/promises');
    // File exists but the oldCode snippet isn't in it (bridge also won't find it).
    (fsMod.readFile as any).mockResolvedValue(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentAgreementLine</Name></AxTable>`,
    );

    const replaceCode = vi.fn(async () => {
      throw new Error('oldCode not found in ContosoRentAgreementLine.initValue');
    });
    (ctx as any).bridge = { isReady: true, metadataAvailable: true, replaceCode, refreshProvider: vi.fn() };

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentAgreementLine',
        operation: 'replace-code',
        methodName: 'initValue',
        oldCode: 'super();',
        newCode: 'super();\nthis.Qty = 1;',
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentAgreementLine.xml',
      }),
      ctx,
    );

    expect(result.isError).toBe(true);
    // Must surface the original error AND the add-method/get_object_info tip.
    expect(result.content[0].text).toMatch(/oldCode not found/i);
    expect(result.content[0].text).toMatch(/get_object_info|add-method/i);
  });
});

// ─── replace-all-fields EDT base type resolution ──────────────────────────────

describe('replace-all-fields EDT base type resolution', () => {
  const TABLE_FILE_PATH = 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\MyTable.xml';

  const buildBridgeContext = (dbGetImpl?: () => any): XppServerContext => {
    const stmt = {
      all: vi.fn(() => []),
      get: dbGetImpl ? vi.fn(dbGetImpl) : vi.fn(() => undefined),
      run: vi.fn(),
    };
    return {
      symbolIndex: {
        searchSymbols: vi.fn(() => []),
        getSymbolByName: vi.fn(() => undefined),
        getCustomModels: vi.fn(() => ['MyModel']),
        db: { prepare: vi.fn((..._args: any[]) => stmt), stmt },
        getReadDb: vi.fn(function (this: any) { return this.db; }),
      } as any,
      parser: {} as any,
      workspaceScanner: {} as any,
      hybridSearch: {} as any,
      bridge: { isReady: true, metadataAvailable: true } as any,
    };
  };

  beforeEach(async () => {
    mockBridgeReplaceAllFields.mockClear();
    // Override readFile for table XML (module-level mock returns class XML by default)
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValue(
      `<?xml version="1.0" encoding="utf-8"?><AxTable><Name>MyTable</Name><Fields /></AxTable>`,
    );
  });

  it('resolves EDT base type and passes it to bridgeReplaceAllFields when type is omitted', async () => {
    let callCount = 0;
    const ctx = buildBridgeContext(() => {
      callCount++;
      if (callCount === 1) return { extends: 'Real', enum_type: null }; // AmountCur row
      return undefined; // Real is a primitive — not in edt_metadata
    });

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        operation: 'replace-all-fields',
        filePath: TABLE_FILE_PATH,
        fields: [{ name: 'Amount', edt: 'AmountCur' }],
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(mockBridgeReplaceAllFields).toHaveBeenCalledTimes(1);
    const passedFields = mockBridgeReplaceAllFields.mock.calls[0][2] as any[];
    expect(passedFields[0]).toMatchObject({ name: 'Amount', edt: 'AmountCur', type: 'Real' });
  });

  it('leaves type unchanged when caller already provides it', async () => {
    const ctx = buildBridgeContext();

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        operation: 'replace-all-fields',
        filePath: TABLE_FILE_PATH,
        fields: [{ name: 'Amount', edt: 'AmountCur', type: 'Real' }],
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    const passedFields = mockBridgeReplaceAllFields.mock.calls[0][2] as any[];
    expect(passedFields[0]).toMatchObject({ name: 'Amount', edt: 'AmountCur', type: 'Real' });
  });

  it('resolves Enum type via enum_type flag in edt_metadata', async () => {
    const ctx = buildBridgeContext(() => ({ extends: null, enum_type: 'MyStatusEnum' }));

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        operation: 'replace-all-fields',
        filePath: TABLE_FILE_PATH,
        fields: [{ name: 'Status', edt: 'MyStatusEnum' }],
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    const passedFields = mockBridgeReplaceAllFields.mock.calls[0][2] as any[];
    expect(passedFields[0]).toMatchObject({ name: 'Status', edt: 'MyStatusEnum', type: 'Enum' });
  });

  it('falls back to edt name when EDT is not in symbol index', async () => {
    const ctx = buildBridgeContext(() => undefined);

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'MyTable',
        operation: 'replace-all-fields',
        filePath: TABLE_FILE_PATH,
        fields: [{ name: 'Qty', edt: 'InventQty' }],
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    const passedFields = mockBridgeReplaceAllFields.mock.calls[0][2] as any[];
    expect(passedFields[0]).toMatchObject({ name: 'Qty', edt: 'InventQty', type: 'InventQty' });
  });
});

// ─── Provider-refresh scheduling and EDT resolution cost ────────────────────

describe('write-path provider refresh', () => {
  const CLASS_ARGS = {
    objectType: 'class',
    objectName: 'ContosoLatencyProbe',
    modelName: 'Contoso',
    packageName: 'Contoso',
    packagePath: 'K:\\PackagesLocalDirectory',
    addToProject: false,
    sourceCode: 'public class ContosoLatencyProbe\n{\n}\n',
  };

  const bridgeWithRefresh = (extra: Record<string, unknown> = {}) => ({
    isReady: true,
    metadataAvailable: true,
    refreshProvider: vi.fn(async () => ({ refreshed: true, elapsedMs: 7 })),
    validateObject: vi.fn(async () => null),
    createObject: vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\Contoso\\Contoso\\AxClass\\ContosoLatencyProbe.xml',
      message: 'IMetadataProvider.Create',
    })),
    ...extra,
  });

  it('a create answers without waiting for the DiskProvider rebuild', async () => {
    // The rebuild used to be awaited inside every create, so a multi-object
    // scaffold paid for a full DiskProvider rebuild per object, on the response
    // path, for a provider generation the create itself never reads.
    const ctx = buildContext();
    const bridge = bridgeWithRefresh();
    (ctx as any).bridge = bridge;

    const result = await handleCreateD365File(req('create_d365fo_file', CLASS_ARGS), ctx);

    expect((result as any).isError).toBeFalsy();
    expect(bridge.createObject).toHaveBeenCalledTimes(1);
    expect(bridge.refreshProvider).not.toHaveBeenCalled();
  });

  it('the next create settles the rebuild the previous one scheduled', async () => {
    // The guarantee that survives the deferral: an object written this session is
    // resolvable to the NEXT bridge operation. A scaffold that creates an EDT and
    // then a table using it must not read the pre-EDT model.
    const ctx = buildContext();
    const bridge = bridgeWithRefresh();
    (ctx as any).bridge = bridge;

    await handleCreateD365File(req('create_d365fo_file', CLASS_ARGS), ctx);
    expect(bridge.refreshProvider).not.toHaveBeenCalled();

    await handleCreateD365File(
      req('create_d365fo_file', { ...CLASS_ARGS, objectName: 'ContosoLatencyProbe2' }),
      ctx,
    );
    expect(bridge.refreshProvider).toHaveBeenCalledTimes(1);
    // …and the second create's own rebuild is still outstanding, not awaited.
    expect(bridge.createObject).toHaveBeenCalledTimes(2);
  });

  it('a modify settles an outstanding rebuild before its first bridge attempt', async () => {
    // Without this the modify would still recover — via the null-result auto-retry
    // — but only after a wasted round trip into the C# process.
    const fsMod = await import('fs/promises');
    (fsMod.readFile as any).mockResolvedValueOnce(
      `<?xml version="1.0"?><AxTable><Name>ContosoRentEquipmentTable</Name></AxTable>`,
    );

    const ctx = buildContext();
    const addIndex = vi.fn(async (..._args: any[]) => ({ success: true, api: 'IMetaTableProvider.Update' }));
    const bridge = bridgeWithRefresh({ addIndex });
    (ctx as any).bridge = bridge;

    // Stand in for a create earlier in the session that deferred its rebuild.
    void debouncedRefresh.refresh(bridge as any);
    expect(bridge.refreshProvider).not.toHaveBeenCalled();

    const result = await modifyD365FileTool(
      req('modify_d365fo_file', {
        objectType: 'table',
        objectName: 'ContosoRentEquipmentTable',
        operation: 'add-index',
        indexName: 'EquipmentIdx',
        indexFields: [{ fieldName: 'ContosoRentEquipmentId' }],
        filePath: 'K:\\PackagesLocalDirectory\\MyPackage\\MyModel\\AxTable\\ContosoRentEquipmentTable.xml',
      }),
      ctx,
    );

    expect(result.isError).toBeFalsy();
    expect(bridge.refreshProvider).toHaveBeenCalledTimes(1);
    // One attempt — the refresh happened before it, not as a retry after a null.
    expect(addIndex).toHaveBeenCalledTimes(1);
  });
});

describe('EDT base-type resolution cost', () => {
  const tableArgs = (fields: Array<Record<string, unknown>>) => ({
    objectType: 'table-extension',
    objectName: 'ContosoEdtProbe.Extension',
    modelName: 'Contoso',
    packageName: 'Contoso',
    packagePath: 'K:\\PackagesLocalDirectory',
    addToProject: false,
    properties: { fields },
  });

  it('asks the bridge once per DISTINCT edt, and not again in a later create', async () => {
    // One sequential readEdt per FIELD meant a wide table waited out N round trips
    // into the single-threaded C# process for values that cannot change under it,
    // and two fields sharing an EDT paid for it twice.
    let inFlight = 0;
    let maxInFlight = 0;
    const readEdt = vi.fn(async (name: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve(); // one microtask — a sequential caller can never overlap here
      inFlight--;
      return { baseType: name === 'ContosoWhen' ? 'Date' : 'Real' };
    });
    const ctx = buildContext();
    const createObject = vi.fn(async (..._args: any[]) => ({
      success: true,
      filePath: 'K:\\PackagesLocalDirectory\\Contoso\\Contoso\\AxTableExtension\\ContosoEdtProbe.Extension.xml',
      message: 'IMetadataProvider.Create',
    }));
    (ctx as any).bridge = {
      isReady: true,
      metadataAvailable: true,
      readEdt,
      createObject,
      refreshProvider: vi.fn(async () => ({ refreshed: true, elapsedMs: 1 })),
      validateObject: vi.fn(async () => null),
    };

    const result = await handleCreateD365File(
      req('create_d365fo_file', tableArgs([
        { name: 'RateA', edt: 'ContosoAmount' },
        { name: 'RateB', edt: 'ContosoAmount' },
        { name: 'When', edt: 'ContosoWhen' },
      ])),
      ctx,
    );

    expect((result as any).isError).toBeFalsy();
    expect(readEdt).toHaveBeenCalledTimes(2);
    // Both distinct EDTs were in flight together — the loop no longer awaits one
    // round trip before issuing the next.
    expect(maxInFlight).toBe(2);
    const fields = (createObject.mock.calls[0][0] as any).fields as any[];
    expect(fields.map(f => f.type)).toEqual(['Real', 'Real', 'Date']);

    // Second create, same EDTs: memoized, so no further round trips at all.
    await handleCreateD365File(
      req('create_d365fo_file', {
        ...tableArgs([{ name: 'RateC', edt: 'ContosoAmount' }]),
        objectName: 'ContosoEdtProbe2.Extension',
      }),
      ctx,
    );
    expect(readEdt).toHaveBeenCalledTimes(2);
  });
});

// ─── validate_object_naming — both element-extension suffix forms (issue #986) ─
//
// `Base.{Infix}Extension` and `Base.{ModelToken}` are BOTH shipped AOT. A census
// of all 214 packages in PackagesLocalDirectory finds 1,453 of 2,563 dotted
// extension names — 57 % — using the bare model token
// (CustTable.AdvancedQualityManagement, AppCopilotAgentType.Foundation,
// ModuleAxapta.ApplicationCommon). Under the prefix style the validator called
// that an ERROR and offered to rename it, while under the model-name style the
// same name was correct — and `applyObjectPrefix` has always written a bare
// model-token suffix through unchanged. The checker was refusing what the writer
// supports.
describe('validate_object_naming — element-extension suffix forms', () => {
  let ctx: XppServerContext;

  beforeEach(() => {
    ctx = buildContext();
    (ctx.symbolIndex.db as any).stmt.get.mockReturnValue(undefined);
    (ctx.symbolIndex.db as any).stmt.all.mockReturnValue([]);
    // The DEFAULT style — the one that used to error.
    vi.mocked(getExtensionNamingStyle).mockReturnValue('prefix');
  });

  const check = (proposedName: string) =>
    validateObjectNamingTool(
      req('validate_object_naming', {
        proposedName,
        objectType: 'enum-extension',
        baseObjectName: 'NumberSeqModule',
        modelName: 'ContosoRobotics',
        modelPrefix: 'CR',
      }),
      ctx,
    );

  it('accepts the bare model-token suffix under the PREFIX style too', async () => {
    const result = await check('NumberSeqModule.ContosoRobotics');
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).not.toMatch(/ERRORS \(\d/);
    expect(result.content[0].text).not.toMatch(/must end with 'Extension'/);
  });

  it('still accepts the infix form', async () => {
    const result = await check('NumberSeqModule.CRExtension');
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).not.toMatch(/ERRORS \(\d/);
    expect(result.content[0].text).not.toMatch(/neither of the two forms/);
  });

  it('warns — never errors — for a suffix that is neither form, and names both', async () => {
    const result = await check('NumberSeqModule.ConDemoRent');
    expect(result.isError).toBeFalsy();
    // The house convention still shows...
    expect(result.content[0].text).toMatch(/neither of the two forms/);
    // Both acceptable forms are named: the model's infix one and the bare token.
    expect(result.content[0].text).toMatch(/CRExtension/);
    expect(result.content[0].text).toMatch(/ContosoRobotics \(bare model name\)/);
    // ...but a legal, buildable AOT name is not an error.
    expect(result.content[0].text).not.toMatch(/ERRORS \(\d/);
  });

  it('still errors when the base half does not match the object being extended', async () => {
    // The rule that IS about correctness, not convention, is untouched.
    const result = await check('SomeOtherEnum.ContosoRobotics');
    expect(result.content[0].text).toMatch(/Extension base \(before '\.'\) must exactly match/);
  });
});
