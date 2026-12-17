import { expect, it } from 'vitest';
import { createOperationsRefusal, MAX_BATCH_OPERATIONS } from '../../src/tools/write/createOperations';

it('a create with more operations than one call runs is refused before the object is written', () => {
  const operations = Array.from({ length: MAX_BATCH_OPERATIONS + 1 }, (_, i) => ({ operation: 'add-field', fieldName: `A${i}`, fieldType: 'String' }));
  const create = { objectType: 'table', objectName: 'ContosoTable' };
  expect(createOperationsRefusal(operations, create)).toContain('Nothing was written');
  expect(createOperationsRefusal(operations.slice(1), create)).toBeUndefined();
});
