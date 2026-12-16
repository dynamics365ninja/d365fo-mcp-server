/**
 * A modify that names an extension nobody has created yet: which operations may create it.
 *
 * Measured on the platform: remove-*, rename-*, modify-field/-index/-enum-value, replace-code and
 * the control restructuring operations can only fail on a new extension, and each one left an
 * empty extension in the model.
 */
import { describe, expect, it, vi } from 'vitest';

const { findBaseObjectXml } = vi.hoisted(() => ({ findBaseObjectXml: vi.fn(async (): Promise<string | null> => null) }));
vi.mock('../../src/utils/baseObjectXml.js', async importOriginal => ({
  ...await importOriginal<object>(), findBaseObjectXml,
}));

import { D365FO_FILE_OP_SPECS } from '../../src/tools/specs/d365foFileOpSpecs';
import { missingExtensionVerdict, startsAnExtension } from '../../src/tools/write/missingExtension';

const verdict = (objectType: string, operation: string, base: string | null = 'K:/PLD/Base.xml', name = 'CustGroup.ContosoExtension') =>
  missingExtensionVerdict({ modelName: 'ContosoExt' }, objectType, name, operation, {}, async () => base);

describe('modify on an extension that does not exist', () => {
  it.each([
    ['table-extension', 'remove-field'], ['table-extension', 'modify-field'], ['table-extension', 'rename-field'],
    ['table-extension', 'modify-index'], ['enum-extension', 'remove-enum-value'], ['enum-extension', 'modify-enum-value'],
    ['form-extension', 'remove-control'], ['form-extension', 'rename-control'], ['class-extension', 'replace-code'], ['class-extension', 'remove-method'],
    ['security-role-extension', 'remove-duty'],
  ])('%s: %s creates nothing and says so', async (objectType, operation) => {
    const v = await verdict(objectType, operation);
    expect(v.createFirst).toBeUndefined();
    expect(v.refusal).toContain(`${operation} NOT applied: ${objectType} "CustGroup.ContosoExtension" was not found in model ContosoExt`);
    expect(v.refusal).toContain('no extension was created');
  });

  it.each([
    ['table-extension', 'add-field'], ['table-extension', 'add-field-modification'], ['table-extension', 'replace-all-fields'],
    ['form-extension', 'modify-property'], ['class-extension', 'add-method'], ['menu-extension', 'add-submenu'],
    ['security-role-extension', 'add-duty'], ['query-extension', 'add-query-range'],
  ])('%s: %s still creates it', async (objectType, operation) => {
    expect(await verdict(objectType, operation)).toEqual({ createFirst: { objectType, objectName: 'CustGroup.ContosoExtension' } });
  });

  it.each([
    ['query-extension', 'add-index'], ['query-extension', 'remove-query-range'],
    ['form-extension', 'move-control'], ['form-extension', 'wrap-controls'],
  ])('%s: %s is refused as an operation the type does not have', async (objectType, operation) => {
    const v = await verdict(objectType, operation);
    expect(v.createFirst).toBeUndefined();
    expect(v.refusal).toContain(`${operation} does not work on objectType="${objectType}"`);
    expect(v.refusal).not.toContain('pass that objectName');
  });

  it('names the operation that changes the base member', async () => {
    expect((await verdict('table-extension', 'modify-field')).refusal).toContain('add-field-modification');
    expect((await verdict('form-extension', 'remove-control')).refusal).toContain('modify-property');
  });

  it('leaves a name whose base does not exist to the ordinary "not found" answer', async () => {
    expect(await verdict('table-extension', 'remove-field', null)).toEqual({});
  });

  it('every operation that edits an existing member is refused, whatever is added to the specs', () => {
    expect(Object.keys(D365FO_FILE_OP_SPECS).filter(op => !op.startsWith('add-') && startsAnExtension(op)).sort())
      .toEqual(['modify-property', 'replace-all-fields']);
  });

  it.each([['edt-extension', 'edt'], ['data-entity-extension', 'data-entity'], ['menu-extension', 'menu']])(
    '%s: finds a base the name lookup does not see in another model', async (objectType, baseType) => {
      findBaseObjectXml.mockImplementation(async (...a: unknown[]) => (a[0] === baseType && a[1] === 'CustGroup' ? '<Ax/>' : null));
      const operation = objectType === 'menu-extension' ? 'add-submenu' : 'modify-property';
      expect((await verdict(objectType, operation, null)).createFirst).toEqual({ objectType, objectName: 'CustGroup.ContosoExtension' });
      findBaseObjectXml.mockImplementation(async () => null);
    });
});
