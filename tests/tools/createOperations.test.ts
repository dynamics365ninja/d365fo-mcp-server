/** H-008: create wrote the object, then found that an entry of operations[] could never run. */
import { describe, expect, it } from 'vitest';
import { createOperationsRefusal } from '../../src/tools/write/createOperations';
import { entityLabelNote } from '../../src/tools/write/entityLabelNote';

const table = { objectType: 'table', objectName: 'ContosoRent' };
const ask = (...operations: unknown[]) => createOperationsRefusal(operations, table);

describe('operations[] of a create', () => {
  it.each([
    ['not an object', 'add-field', 'not an object'],
    ['no operation', { fieldName: 'A' }, 'has no `operation`'],
    ['an unknown operation', { operation: 'add-feild', fieldName: 'A' }, 'operation:'],
    ['nothing to change', { operation: 'modify-field', fieldName: 'A' }, 'no parameter that changes anything'],
    ['a wrong relation value', { operation: 'add-relation', params: { relationName: 'R', relatedTable: 'CustTable', relationConstraints: [{ fieldName: 'A', relatedFieldName: 'AccountNum' }], relationCardinality: 'Lots' } }, 'Lots'],
  ])('%s is refused before the create', (_, entry, why) => {
    const refusal = ask({ operation: 'add-field', fieldName: 'A', fieldType: 'String' }, entry);
    expect(refusal).toContain('operations[1]: ');
    expect(refusal).toContain(why);
    expect(refusal).toContain('Nothing was written');
  });

  it('usable entries pass, in either shape', () => {
    expect(ask({ operation: 'add-field', fieldName: 'A', fieldType: 'String' }, { operation: 'add-index', params: { indexName: 'I', indexFields: ['A'] } })).toBeUndefined();
    expect(createOperationsRefusal(undefined, table)).toBeUndefined();
  });
});

describe('a data entity with the label of another (H-006)', () => {
  const index = (names: string[]) => ({ getReadDb: () => ({ prepare: () => ({ all: (label: string) => (label === '@SYS1' ? names.map(name => ({ name })) : []) }) }) }) as any;
  const entity = (label: string) => `<AxDataEntityView>\n\t<Name>ContosoE</Name>\n\t<Label>${label}</Label>\n</AxDataEntityView>`;

  it('is told which', () => {
    expect(entityLabelNote(entity('@SYS1'), 'ContosoE', index(['CustA']))).toContain('also that of data entity CustA; xppbp reports DataEntityDuplicateLabelCheck');
    expect(entityLabelNote(entity('@SYS1'), 'ContosoE', index(['A', 'B', 'C', 'D', 'E']))).toContain('A, B, C and 2 more');
    expect(entityLabelNote(entity('@SYS2'), 'ContosoE', index(['CustA']))).toBe('');
    expect(entityLabelNote('<AxTable><Label>@SYS1</Label></AxTable>', 'T', index(['CustA']))).toBe('');
    expect(entityLabelNote(entity('@SYS1'), 'ContosoE', undefined)).toBe('');
  });
});
