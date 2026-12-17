/** Two title fields on one field: xppbp objects, the write did not say a word (H-035). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const modify = vi.hoisted(() => vi.fn());
vi.mock('../../src/tools/write/modifyD365File', () => ({ modifyD365FileTool: modify }));

import { d365foFileTool } from '../../src/tools/d365foFile';
import { guardWrittenFile } from '../../src/tools/write/writtenFileGuard';
import { replacementKeyNote, sameTitleFieldsNote } from '../../src/tools/write/titleFieldNote';

const dir = mkdtempSync(join(tmpdir(), 'title-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => { modify.mockReset(); modify.mockResolvedValue({ content: [{ type: 'text', text: 'ok' }] }); });

const table = (one: string, two: string) =>
  `<AxTable>\n\t<Name>ContosoT</Name>\n\t<TitleField1>${one}</TitleField1>\n\t<TitleField2>${two}</TitleField2>\n</AxTable>\n`;
const pair = (name: string, value: string) => `<AxPropertyModification><Name>${name}</Name><Value>${value}</Value></AxPropertyModification>`;
const guard = (xml: string, path: string, extra = {}) => {
  const file = join(dir, 't.xml');
  writeFileSync(file, xml);
  return guardWrittenFile(file, xml, 'modify-property', { objectType: 'table', propertyPath: path, propertyValue: 'Description', ...extra });
};

describe('both title fields name one field', () => {
  it('is said after a write of either', async () => {
    const same = table('Description', 'description');
    expect(await guard(same, 'TitleField1')).toContain('both "Description"; xppbp reports BPErrorTableTitleField2NotDeclared');
    expect(await guard(same, 'titlefield2')).toContain('BPErrorTableTitleField2NotDeclared');
    expect(await guard(same, 'TableGroup', { propertyValue: '' })).not.toContain('TitleField');
    expect(await guard(table('Description', 'Code'), 'TitleField1')).toBe('');
  });

  it.each([
    ['one is absent', '<AxTable><Name>T</Name><TitleField1>A</TitleField1></AxTable>', false],
    ['both are empty', table('', ''), false],
    ['a view, which the rule does not read', '<AxView><TitleField1>A</TitleField1><TitleField2>A</TitleField2></AxView>', false],
    ['an extension sets both', `<AxTableExtension><PropertyModifications>${pair('TitleField1', 'A')}${pair('TitleField2', 'A')}</PropertyModifications></AxTableExtension>`, true],
    ['an extension sets one', `<AxTableExtension><PropertyModifications>${pair('TitleField1', 'A')}</PropertyModifications></AxTableExtension>`, false],
  ])('%s', (_, xml, said) => {
    expect(sameTitleFieldsNote(xml) !== '').toBe(said);
  });

  it('is said of an extension that repeats a title field of its base table', () => {
    const extension = `<AxTableExtension><Name>ContosoT.Ext</Name><PropertyModifications>${pair('TitleField1', 'Code')}</PropertyModifications></AxTableExtension>`;
    expect(sameTitleFieldsNote(extension, table('Description', 'Code'))).toContain('both "Code"');
    expect(sameTitleFieldsNote(extension, table('Description', 'Name'))).toBe('');
  });

  it('is said when the batch stops before the entry that was to judge it, and kept apart per table', async () => {
    const file = join(dir, 'stopped.xml');
    writeFileSync(file, table('A', 'A'));
    modify.mockImplementationOnce(async (_r, _c, outcome) => { outcome.filePath = file; return { content: [{ type: 'text', text: 'ok' }] }; });
    modify.mockResolvedValueOnce({ content: [{ type: 'text', text: 'no' }], isError: true });
    const run = (second: object) => d365foFileTool({ method: 'tools/call', params: { name: 'd365fo_file', arguments: {
      action: 'modify', objectType: 'table', objectName: 'ContosoT', operations: [
        { operation: 'modify-property', propertyPath: 'TitleField1', propertyValue: 'A' },
        { operation: 'modify-property', propertyPath: 'TitleField2', propertyValue: 'B', ...second },
      ],
    } } } as never, { symbolIndex: {} } as never) as Promise<{ content: { text: string }[] }>;
    expect((await run({})).content[0].text).toContain('both "A"');
    modify.mockClear();
    await run({ objectName: 'ContosoOther' });
    expect(modify.mock.calls[0][0].params.arguments.batchAdvice.suppressTitleFieldNote).toBe(false);
  });

  it('in a batch only the last entry that sets one judges the pair', async () => {
    await d365foFileTool({ method: 'tools/call', params: { name: 'd365fo_file', arguments: {
      action: 'modify', objectType: 'table', objectName: 'ContosoT', operations: [
        { operation: 'modify-property', propertyPath: 'TitleField1', propertyValue: 'A' },
        { operation: 'modify-property', params: { propertyPath: 'TitleField2', propertyValue: 'B' } },
        { operation: 'modify-property', propertyPath: 'TableGroup', propertyValue: 'Main' },
      ],
    } } } as never, { symbolIndex: {} } as never);
    const told = modify.mock.calls.map(c => c[0].params.arguments.batchAdvice.suppressTitleFieldNote);
    expect(told).toEqual([true, false, false]);
    expect(await guard(table('Description', 'Description'), 'TitleField1', { batchAdvice: { suppressTitleFieldNote: true } })).toBe('');
  });
});

describe('an alternate key without a replacement key (H-023)', () => {
  const xml = (extra: string, root = 'AxTable') => `<${root}>\n\t<Name>T</Name>\n${extra}</${root}>`;
  const note = (file: string, operation = 'add-index', alternate = true) => replacementKeyNote(operation, { indexName: 'Idx', indexAlternateKey: alternate }, file);

  it('is said with the call that sets it', () => {
    expect(note(xml(''))).toContain('propertyPath="ReplacementKey" propertyValue="Idx"');
    expect(note(xml('\t<PrimaryIndex>SurrogateKey</PrimaryIndex>\n'), 'modify-index')).toContain('BPTableWithRecIdIndexMissingReplacementKey');
  });

  it('is not said where the rule does not apply', () => {
    expect(note(xml('\t<ReplacementKey>Idx</ReplacementKey>\n'))).toBe('');
    expect(note(xml('\t<PrimaryIndex>Idx</PrimaryIndex>\n'))).toBe('');
    expect(note(xml('', 'AxTableExtension'))).toBe('');
    expect(note(xml(''), 'add-index', false)).toBe('');
    expect(note(xml(''), 'add-field')).toBe('');
  });

  it('nor when a later entry of the batch sets it', async () => {
    await d365foFileTool({ method: 'tools/call', params: { name: 'd365fo_file', arguments: {
      action: 'modify', objectType: 'table', objectName: 'ContosoT', operations: [
        { operation: 'add-index', indexName: 'Idx', indexFields: ['A'], indexAlternateKey: true },
        { operation: 'modify-property', propertyPath: 'ReplacementKey', propertyValue: 'Idx' },
      ],
    } } } as never, { symbolIndex: {} } as never);
    expect(modify.mock.calls.map(c => c[0].params.arguments.batchAdvice.setsReplacementKey)).toEqual([true, false]);
  });
});
