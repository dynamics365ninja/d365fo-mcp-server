/** Replies the eval wave of 2026-12-31 found incomplete or misleading. */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tryBridgeTable } from '../../src/bridge/bridgeAdapter';
import { xppKnowledgeTool } from '../../src/tools/knowledge/xppKnowledge';
import { codeGenTool } from '../../src/tools/smart/codeGen';
import { FormPatternTemplates } from '../../src/utils/formPatternTemplates';
import { inGitWorkTree } from '../../src/utils/gitWorkTree';
import { ensureXppDocComment } from '../../src/utils/xppDocGen';
import { reindentXppSource } from '../../src/utils/xppFormat';

const textOf = (r: any): string => r.content[0].text;

describe('an attribute list over several lines', () => {
  const method = [
    '[',
    '        DataMemberAttribute(\'Names\'),',
    '        SysOperationLabelAttribute(literalStr("[x"))',
    '    ]',
    '    public int parmNames(int _names = names)',
    '    {',
    '        return names;',
    '    }',
  ].join('\n');

  it('keeps the signature at the level of the method', () => {
    const lines = reindentXppSource(method).split('\n');
    expect(lines.slice(0, 6)).toEqual([
      '    [',
      '        DataMemberAttribute(\'Names\'),',
      '        SysOperationLabelAttribute(literalStr("[x"))',
      '    ]',
      '    public int parmNames(int _names = names)',
      '    {',
    ]);
    expect(reindentXppSource(lines.join('\n'))).toBe(lines.join('\n'));
  });

  it('gets the documentation of its method', () => {
    const documented = ensureXppDocComment(method);
    expect(documented).toMatch(/^\s*\/\/\/ <summary>/);
    expect(documented).toContain('<param name="_names">');
    expect(documented).toContain('/// <returns>');
  });

  it('is not a container assignment in a body', () => {
    const source = '    void run()\n    {\n        [first,\n         second] = this.pair();\n        first = 1;\n    }';
    expect(reindentXppSource(source)).toBe(source);
  });
});

describe('get_object_info(table)', () => {
  const table = {
    name: 'ContosoRent', tabletype: 'TempDB', relations: [], methods: [],
    fields: [{ name: 'Status', fieldType: 'Enum', enumType: 'ContosoStatus', mandatory: false }],
    fieldGroups: [{ name: 'Overview', fields: ['Status', 'RentId'] }],
    indexes: [{ name: 'RentIdx', allowDuplicates: false, alternateKey: true, fields: ['RentId'] }],
  };
  const read = async (xml: string | null) => textOf(await tryBridgeTable(
    { isReady: true, metadataAvailable: true, readTable: vi.fn(async () => table) } as any,
    'ContosoRent', 0, 0, undefined, { readXml: async () => xml }));

  it('names the enum, the field groups and the alternate key', async () => {
    const text = await read(null);
    expect(text).toContain('- **Status**: Enum: ContosoStatus');
    expect(text).toContain('- **Overview**: Status, RentId');
    expect(text).toContain('**(unique)** **(alternate key)**');
    expect(text).toContain('**TableType:** TempDB');
  });

  it('reads the properties of the table, not those of a field', async () => {
    const text = await read('<AxTable><Name>ContosoRent</Name><TitleField1>RentId</TitleField1><FieldGroups />' +
      '<Fields><AxTableField><ConfigurationKey>LedgerBasic</ConfigurationKey></AxTableField></Fields></AxTable>');
    expect(text).toContain('**TitleField1:** RentId');
    expect(text).not.toContain('LedgerBasic');
  });
});

describe('get_knowledge', () => {
  it.each([['data contracts', '## SysOperation Framework'], ['string functions', '## Run-Time (Predefined) Functions']])(
    '%s: the topic about it comes first', async (topic, title) => {
      const text = textOf(await xppKnowledgeTool({ params: { arguments: { topic } } } as any));
      expect(text.slice(0, title.length)).toBe(title);
    });
});

describe('generated code', () => {
  const generate = async (args: Record<string, unknown>) =>
    textOf(await codeGenTool({ method: 'tools/call', params: { name: 'generate_code', arguments: args } } as any));

  it('advises DataEventHandler for table events', async () => {
    const text = await generate({ pattern: 'event-handler', name: 'ContosoRent' });
    expect(text).toContain('repeating the [DataEventHandler] method');
    expect(text).not.toContain('repeating the [SubscribesTo]');
  });

  it('says that raw texts are placeholders for labels', async () => {
    expect(await generate({ pattern: 'sysoperation', name: 'ContosoRentJob' })).toContain('replace them with labels');
  });

  it('asks for TestEssentials only with the attributes that need it', async () => {
    const text = await generate({ pattern: 'systest', name: 'ContosoRentJob' });
    expect(text).not.toContain('must reference **TestEssentials**');
    expect(text).toContain('only if you add [SysTestCategory]');
  });
});

describe('DetailsMaster overview group', () => {
  const overview = (gridFields: string[]) =>
    FormPatternTemplates.buildDetailsMaster({ formName: 'ContosoRent', gridFields, gridDataGroup: 'Overview' })
      .split('<Name>OverviewGroup</Name>')[1].split('<Name>TabPageGeneral</Name>')[0];

  it('is bound to the field group only when it holds all its fields', () => {
    expect(overview(['A1'])).toContain('<DataGroup>Overview</DataGroup>');
    expect(overview(['A1', 'B1', 'C1'])).not.toContain('<DataGroup>');
  });
});

describe('inGitWorkTree', () => {
  let dir = '';
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = ''; });

  it('finds the repository above a deleted file', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-work-tree-'));
    const file = path.join(dir, 'ContosoExt', 'AxClass', 'ContosoRent.xml');
    expect(inGitWorkTree(file)).toBe(false);
    fs.mkdirSync(path.join(dir, '.git'));
    expect(inGitWorkTree(file)).toBe(true);
  });
});
