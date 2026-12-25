/**
 * find_references as data: one entry per caller, not one per reference.
 *
 * Each reference used to repeat the caller, path and model of its method, so a method that
 * reads a field on five lines cost five full rows. Nothing may get lost by the grouping:
 * every line, every reference type and the path, which every kind of object has.
 */
import { describe, expect, it } from 'vitest';
import { groupByCaller, xrefData, type XrefRow } from '../../src/bridge/xrefAnswer';
import { answerNotes } from '../../src/utils/structuredOutput';

const method = (line: number, referenceType: string, extra: Partial<XrefRow> = {}): XrefRow => ({
  from: 'code',
  caller: 'ContosoRentService.process',
  path: '/Classes/ContosoRentService/Methods/process',
  line,
  model: 'ContosoExt',
  referenceType,
  ...extra,
});

describe('groupByCaller', () => {
  it('gives one entry per caller with its lines by reference type', () => {
    expect(groupByCaller([method(42, 'field-access'), method(88, 'call'), method(57, 'field-access')])).toEqual([
      {
        from: 'code',
        caller: 'ContosoRentService.process',
        path: '/Classes/ContosoRentService/Methods/process',
        model: 'ContosoExt',
        uses: { 'field-access': [42, 57], call: [88] },
      },
    ]);
  });

  it('keeps two references on one line', () => {
    expect(groupByCaller([method(42, 'call'), method(42, 'call')])[0].uses).toEqual({ call: [42, 42] });
  });

  it.each([
    ['a class method', 'ContosoRentService.process', '/Classes/ContosoRentService/Methods/process'],
    ['a class', 'ContosoRentService', '/Classes/ContosoRentService'],
    ['a table method', 'ContosoRentTable.find', '/Tables/ContosoRentTable/Methods/find'],
    [
      'a form data source method',
      'ContosoRentForm',
      '/Forms/ContosoRentForm/DataSources/ContosoRentTable/Methods/write',
    ],
    ['a local function', 'ContosoRentService.process', '/Classes/ContosoRentService/Methods/process/addLine'],
  ])('gives the path of %s', (_, caller, path) => {
    expect(groupByCaller([method(1, 'call', { caller, path })])[0].path).toBe(path);
  });

  it('does not merge callers of one name in different places', () => {
    const at = (dataSource: string) =>
      method(5, 'call', {
        caller: 'ContosoRentForm',
        path: `/Forms/ContosoRentForm/DataSources/${dataSource}/Methods/init`,
      });
    expect(groupByCaller([at('ContosoRentTable'), at('ContosoRentLine')])).toHaveLength(2);
    expect(groupByCaller([method(5, 'call'), method(5, 'call', { model: 'ContosoCore' })])).toHaveLength(2);
  });

  it('gives metadata, which has no line, its reference type and a count when repeated', () => {
    const row: XrefRow = {
      from: 'metadata',
      caller: 'Form ContosoRentForm › ContosoRentTable › Table',
      path: 'Form/ContosoRentForm/FormDataSourceRoot/ContosoRentTable?Table',
      model: 'ContosoExt',
      referenceType: 'reference',
    };
    expect(groupByCaller([row])).toEqual([row]);
    expect(groupByCaller([row, row])).toEqual([{ ...row, count: 2 }]);
  });
});

describe('xrefData', () => {
  it('counts references, not entries, and the notes still leave the rows out', () => {
    const rows = [method(42, 'call'), method(57, 'call')];
    const data = xrefData(
      'ContosoRentTable',
      rows,
      'code',
      { total: 2, metadataTotal: 0, lowerBound: false },
      { byType: new Map([['call', 2]]) },
    );
    expect(data).toMatchObject({ total: 2, listed: 2, bySide: [{ from: 'code', total: 2, listed: 2 }] });
    expect(data.references).toHaveLength(1);
    expect(
      answerNotes(
        '## 📍 References\n\n- **ContosoRentService.process**:42\n- **ContosoRentService.process**:57\n',
        data,
      ),
    ).toEqual([]);
  });
});
