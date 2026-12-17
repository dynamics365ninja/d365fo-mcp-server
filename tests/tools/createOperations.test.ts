/** H-008: create wrote the object, then found that an entry of operations[] could never run. */
import { describe, expect, it } from 'vitest';
import { createOperationsRefusal } from '../../src/tools/write/createOperations';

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
