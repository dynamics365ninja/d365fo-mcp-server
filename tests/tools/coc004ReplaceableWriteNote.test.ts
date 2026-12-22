/**
 * COC004 on the write path. validate_code asks the symbol index whether a wrapped
 * method is [Replaceable] and stays silent when it is, but the note a d365fo_file
 * write appends ran the same rule without the index, so writing the shipped shape
 * (a wrapper of a Replaceable method that returns before next on one branch) came
 * back with "1 error(s). The file IS on disk; these will fail the build." Both now
 * judge the wrapper the same way.
 */

import { describe, it, expect, vi } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';
import { validateWrittenXpp } from '../../src/tools/write/inlineXppValidation';
import type { XppServerContext } from '../../src/types/context';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

vi.mock('../../src/bridge/index', async (orig) => {
  const actual = await orig<typeof import('../../src/bridge/index')>();
  return {
    ...actual,
    bridgeAddMethod: vi.fn(async () => ({ success: true, message: '✅ added' })),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (p.endsWith('.xml')) return CLASS_XML;
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
  }),
  writeFile: vi.fn(async () => {}),
  mkdir: vi.fn(async () => {}),
  access: vi.fn(async () => {}),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false })),
  readdir: vi.fn(async () => []),
  copyFile: vi.fn(async () => {}),
  rename: vi.fn(async () => {}),
  rm: vi.fn(async () => {}),
}));

vi.mock('../../src/utils/configManager', () => ({
  getConfigManager: vi.fn(() => ({
    ensureLoaded: vi.fn(async () => {}),
    getPackagePath: vi.fn(() => 'K:\\PackagesLocalDirectory'),
    getModelName: vi.fn(() => 'ContosoExt'),
    getWriteAnchorModel: vi.fn(() => 'ContosoExt'),
    getToolProjectSwitch: vi.fn(() => null),
    getProjectPath: vi.fn(async () => null),
    getSolutionPath: vi.fn(async () => null),
  })),
  fallbackPackagePath: vi.fn(() => 'C:\\AosService\\PackagesLocalDirectory'),
  extractModelFromFilePath: vi.fn(() => null),
}));

vi.mock('../../src/utils/modelClassifier', () => ({
  registerCustomModel: vi.fn(),
  resolveObjectPrefix: vi.fn(() => ''),
  applyObjectPrefix: vi.fn((name: string) => name),
  getObjectSuffix: vi.fn(() => ''),
  applyObjectSuffix: vi.fn((name: string) => name),
  isCustomModel: vi.fn(() => true),
  isStandardModel: vi.fn(() => false),
}));

const CLASS_XML = `<?xml version="1.0" encoding="utf-8"?>
<AxClass>
  <Name>ContosoTaxCalc_Rent_Contoso_Extension</Name>
  <SourceCode>
    <Declaration><![CDATA[
[ExtensionOf(classStr(ContosoTaxCalc_Rent))]
final class ContosoTaxCalc_Rent_Contoso_Extension
{
}
]]></Declaration>
    <Methods />
  </SourceCode>
</AxClass>`;

const FILE_PATH = 'K:\\PackagesLocalDirectory\\ContosoExt\\ContosoExt\\AxClass\\ContosoTaxCalc_Rent_Contoso_Extension.xml';

/** The shipped shape: return before next on one branch, next in the else. */
const WRAPPER = (method: string) => `    TaxAmountCur ${method}(TradeTotalsBase _totals)
    {
        if (ContosoTaxFeature::isEnabled())
        {
            return 0;
        }
        else
        {
            return next ${method}(_totals);
        }
    }`;

/** ContosoTaxCalc_Rent extends ContosoTaxCalc, whose calcTax is [Replaceable] and post is not. */
const HIERARCHY: Record<string, string | null> = { ContosoTaxCalc: null, ContosoTaxCalc_Rent: 'ContosoTaxCalc' };
const METHODS: Record<string, Record<string, string>> = {
  ContosoTaxCalc: {
    calcTax: '    [Replaceable]\n    TaxAmountCur calcTax(TradeTotalsBase _totals)\n    {\n        return 0;\n    }',
    post: '    TaxAmountCur post(TradeTotalsBase _totals)\n    {\n        return 0;\n    }',
  },
};

function fakeDb() {
  const find = (name: string) => Object.keys(HIERARCHY).find(k => k.toLowerCase() === name.toLowerCase());
  return {
    prepare: (sql: string) => ({
      all: (...p: unknown[]) => {
        if (!/s\.name = \?/.test(sql) || /symbols_fts/.test(sql)) return [];
        const key = find(String(p[0]));
        return key === undefined
          ? []
          : [{ name: key, type: 'class', model: 'ContosoCore', extends_class: HIERARCHY[key], file_path: null }];
      },
      get: (...p: unknown[]) => {
        if (!/type = 'method' AND parent_name = \?/.test(sql)) return undefined;
        const owner = METHODS[String(p[0])];
        const name = owner && Object.keys(owner).find(k => k.toLowerCase() === String(p[1]).toLowerCase());
        return name ? { source: owner[name], source_snippet: null } : undefined;
      },
      run: () => ({ changes: 0 }),
    }),
  };
}

const symbolIndex = () => ({
  searchSymbols: vi.fn(() => []),
  getSymbolByName: vi.fn(() => undefined),
  getCustomModels: vi.fn(() => ['ContosoExt']),
  db: fakeDb(),
  getReadDb: vi.fn(function (this: any) { return this.db; }),
});

const context = (): XppServerContext => ({
  symbolIndex: symbolIndex() as any,
  parser: {} as any,
  workspaceScanner: {} as any,
  hybridSearch: {} as any,
  bridge: { isReady: true, metadataAvailable: true } as any,
} as any);

const addMethod = async (method: string): Promise<string> => {
  const request: CallToolRequest = {
    method: 'tools/call',
    params: {
      name: 'modify_d365fo_file',
      arguments: {
        objectType: 'class',
        objectName: 'ContosoTaxCalc_Rent_Contoso_Extension',
        operation: 'add-method',
        methodName: method,
        sourceCode: WRAPPER(method),
        filePath: FILE_PATH,
      },
    },
  };
  const result: any = await modifyD365FileTool(request, context());
  return result.content?.map((c: any) => c.text).join('\n') ?? '';
};

describe('COC004 in the note a write appends', () => {
  it('stays silent on a wrapper of a [Replaceable] method (modify, end to end)', async () => {
    const text = await addMethod('calcTax');
    expect(text).not.toContain('COC004');
    expect(text).not.toContain('will fail the build');
  });

  it('still reports the same wrapper of a method that is not Replaceable', async () => {
    const text = await addMethod('post');
    expect(text).toContain('COC004');
  });

  it('asks the index on a create, which hands over the whole class', () => {
    const whole = `[ExtensionOf(classStr(ContosoTaxCalc_Rent))]
final class ContosoTaxCalc_Rent_Contoso_Extension
{
${WRAPPER('calcTax')}
}`;
    expect(validateWrittenXpp(whole, undefined, undefined, symbolIndex())).toBe('');
    // Without the index the rule cannot tell, keeps the error and names the exception.
    expect(validateWrittenXpp(whole)).toContain('[Replaceable]');
  });
});
