/** Two title fields on one field: xppbp objects, the write did not say a word (H-035). */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const modify = vi.hoisted(() => vi.fn());
vi.mock('../../src/tools/write/modifyD365File', () => ({ modifyD365FileTool: modify }));

import { d365foFileTool } from '../../src/tools/d365foFile';
import { guardWrittenFile } from '../../src/tools/write/writtenFileGuard';
import { sameTitleFieldsNote } from '../../src/tools/write/titleFieldNote';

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
