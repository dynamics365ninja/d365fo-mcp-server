/**
 * d365fo_file replace-code hands the file as it was before the edit to the X++ check, so the
 * note in its reply is about what the edit broke (see fragmentValidation.test.ts).
 */

import path from 'path';
import { describe, it, expect, vi } from 'vitest';
import { modifyD365FileTool } from '../../src/tools/write/modifyD365File';

const { file } = vi.hoisted(() => ({ file: { xml: '' } }));

vi.mock('../../src/bridge/index', async orig => {
  const actual = await orig<typeof import('../../src/bridge/index')>();
  return {
    ...actual,
    bridgeReplaceCode: vi.fn(
      async (_bridge: unknown, _type: string, _name: string, _method: string, oldCode: string, newCode: string) => {
        file.xml = file.xml.replace(oldCode, () => newCode);
        return { success: true, message: '✅ replaced' };
      },
    ),
    bridgeValidateAfterWrite: vi.fn(async () => null),
  };
});

vi.mock('fs/promises', () => ({
  readFile: vi.fn(async (p: string) => {
    if (p.endsWith('.xml')) return file.xml;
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

const XML = `<?xml version="1.0" encoding="utf-8"?>
<AxClass>
  <Name>CustTableContoso_Extension</Name>
  <SourceCode>
    <Declaration><![CDATA[
[ExtensionOf(tableStr(CustTable))]
final class CustTableContoso_Extension
{
}
]]></Declaration>
    <Methods>
      <Method>
        <Name>contosoLimit</Name>
        <Source><![CDATA[
    public boolean contosoLimit()
    {
        this.CreditMax = 0;
        return true;
    }

]]></Source>
      </Method>
    </Methods>
  </SourceCode>
</AxClass>`;

async function replaceCode(oldCode: string, newCode: string): Promise<string> {
  file.xml = XML;
  const context = {
    symbolIndex: { searchSymbols: () => [], getSymbolByName: () => undefined, getCustomModels: () => ['ContosoExt'] },
    bridge: { isReady: true, metadataAvailable: true },
  };
  const result = await modifyD365FileTool(
    {
      method: 'tools/call',
      params: {
        name: 'modify_d365fo_file',
        arguments: {
          objectType: 'class',
          objectName: 'CustTableContoso_Extension',
          operation: 'replace-code',
          oldCode,
          newCode,
          filePath: path.join(
            'K:\\PackagesLocalDirectory',
            'ContosoExt',
            'ContosoExt',
            'AxClass',
            'CustTableContoso_Extension.xml',
          ),
        },
      },
    } as any,
    context as any,
  );
  const text = (result as any).content[0].text as string;
  expect(text).toContain('Result on disk');
  return text;
}

describe('the note of a replace-code', () => {
  it('has no error for a correct statement in a table extension', async () => {
    expect(await replaceCode('this.CreditMax = 0;', 'this.CreditMax = 5;')).not.toContain('will fail the build');
  });

  it('has the error the edit caused, on its line in the file', async () => {
    const text = await replaceCode('return true;', 'this.CreditMax = 1;');
    expect(text).toContain('[RET001] (line 15 of the file)');
  });
});
