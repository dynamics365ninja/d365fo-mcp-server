/** Which objects run_bp_check can hand to xppbp. Oracle: the list xppbp prints when it refuses a type. */
import { describe, expect, it } from 'vitest';
import {
  CHECKABLE_INDEX_TYPES, elementTypeForFolder, elementTypeForIndexType,
} from '../../src/tools/sdlc/bpElementTypes';
import { describeNonRun, normalizeElementType, resolveElementType } from '../../src/tools/sdlc/runBpCheck';

/** Verbatim from xppbp 7.0.7996.33: "The element type 'edt' is invalid. Supported types are …". */
const SUPPORTED = ('Class, Table, Form, View, Enum, ExtendedDataType, Menu, ConfigurationKey, LicenseCode, Macro, Map, Query, ' +
  'Service, ServiceGroup, MenuItemDisplay, MenuItemAction, MenuItemOutput, SecurityPrivilege, Infopart, IgnoreList, Report, ' +
  'AggregateDimension, AggregateMeasurement, SecurityRole, DataEntityView, AggregateDataEntity, SecurityDuty, ' +
  'CompositeDataEntityView, TableExtension, FormExtension, MenuExtension').toLowerCase().split(', ');

const index = (rows: Array<{ name: string; type: string; file_path?: string }>) => ({
  prepare: () => ({
    all: (...params: unknown[]) => rows.filter(r => params.includes(r.type) && params.some(p => String(p).toLowerCase() === r.name.toLowerCase())),
    get: () => undefined,
  }),
}) as any;

describe('xppbp element types', () => {
  it('every objectType is translated to a type xppbp accepts', () => {
    for (const type of CHECKABLE_INDEX_TYPES) expect(SUPPORTED, type).toContain(normalizeElementType(type));
  });

  it('every type xppbp supports is mapped, except the suppression lists', () => {
    const folders = ['AxClass', 'AxTable', 'AxForm', 'AxView', 'AxEnum', 'AxEdt', 'AxMenu', 'AxConfigurationKey', 'AxLicenseCode',
      'AxMacroDictionary', 'AxMap', 'AxQuery', 'AxService', 'AxServiceGroup', 'AxMenuItemDisplay', 'AxMenuItemAction',
      'AxMenuItemOutput', 'AxSecurityPrivilege', 'AxInfoPart', 'AxReport', 'AxSecurityRole', 'AxDataEntityView',
      'AxAggregateDataEntity', 'AxSecurityDuty', 'AxCompositeDataEntityView', 'AxTableExtension', 'AxFormExtension', 'AxMenuExtension',
      'AxAggregateDimension', 'AxAggregateMeasurement'];
    expect(SUPPORTED.filter(t => !folders.some(f => elementTypeForFolder(f) === t)))
      .toEqual(['ignorelist']);
  });

  it('an EDT is an ExtendedDataType: `edt` is refused', () => {
    expect(normalizeElementType('edt')).toBe('extendeddatatype');
    expect(normalizeElementType('AxEdt')).toBe('extendeddatatype');
    expect(elementTypeForFolder('AxEdt')).toBe('extendeddatatype');
  });

  it('kinds without an element type stay untranslated', () => {
    for (const t of ['enum-extension', 'edt-extension', 'view-extension', 'security-role-extension']) {
      expect(elementTypeForIndexType(t), t).toBeUndefined();
    }
    expect(elementTypeForFolder('AxTile')).toBeUndefined();
  });
});

describe('a name without a type', () => {
  it('finds a menu item, privilege or duty', () => {
    expect(resolveElementType('ContosoRentView', index([{ name: 'ContosoRentView', type: 'security-privilege' }])))
      .toEqual({ elementType: 'securityprivilege' });
  });

  it('a data entity, indexed as `view`, is told apart by its folder', () => {
    const entity = (folder: string) => index([{ name: 'ContosoRentEntity', type: 'view', file_path: `K:\\Pkg\\ContosoExt\\ContosoExt\\${folder}\\ContosoRentEntity.xml` }]);
    expect(resolveElementType('ContosoRentEntity', entity('AxDataEntityView'))).toEqual({ elementType: 'dataentityview' });
    expect(resolveElementType('ContosoRentEntity', entity('AxView'))).toEqual({ elementType: 'view' });
  });

  it('a form is not ambiguous with the menu item that opens it', () => {
    expect(resolveElementType('ContosoRent', index([
      { name: 'ContosoRent', type: 'menu-item-display' }, { name: 'ContosoRent', type: 'form' },
    ]))).toEqual({ elementType: 'form' });
  });

  it('a class is not ambiguous with a menu of the same name, and a menu is still found', () => {
    expect(resolveElementType('Tax', index([{ name: 'Tax', type: 'menu' }, { name: 'Tax', type: 'class' }])))
      .toEqual({ elementType: 'class' });
    expect(resolveElementType('ContosoMenu', index([{ name: 'ContosoMenu', type: 'menu' }]))).toEqual({ elementType: 'menu' });
  });
});

describe('an object xppbp does not find', () => {
  const output = "1 elements processed.\nBestPractices Error: View 'ContosoRentEntity' not found.\n\nItemNotFound: 1\n\nWarnings: 0\nErrors: 1\n";

  it('is not a completed check', () => {
    expect(describeNonRun(output, 'contosorententity')).toMatch(/found no View named "ContosoRentEntity".*nothing was checked/);
  });

  it('another object of that message does not fail this one', () => {
    expect(describeNonRun(output, 'ContosoRentTable')).toBe('');
  });
});
