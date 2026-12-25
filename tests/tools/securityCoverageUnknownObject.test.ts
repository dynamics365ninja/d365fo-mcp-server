/**
 * security_info(mode="coverage") when no menu item is found.
 *
 * A name the index does not hold (misspelled, or a file never indexed) got the same
 * "No menu items found" as an object that has none, which reads as "not exposed".
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { securityCoverageInfoTool } from '../../src/tools/readers/securityCoverageInfo';

let tmpDir: string;
let index: XppSymbolIndex;

async function coverage(objectName: string, objectType?: string): Promise<string> {
  const result: any = await securityCoverageInfoTool(
    { method: 'tools/call', params: { name: 'security_info', arguments: { objectName, objectType } } } as any,
    { symbolIndex: index } as any,
  );
  expect(result.isError).toBeFalsy();
  return result.content[0].text;
}

const add = (name: string, type: string) =>
  index.addSymbol({ name, type: type as any, filePath: `/${type}/${name}.xml`, model: 'ContosoCore' });

const addExtension = (name: string, type: string, base: string) =>
  index.addSymbol({
    name,
    type: type as any,
    parentName: base,
    extendsClass: base,
    filePath: `/${type}/${name}.xml`,
    model: 'ContosoExt',
  });

const addTarget = (menuItem: string, target: string) =>
  index.db
    .prepare('INSERT INTO menu_item_targets (menu_item_name, menu_item_type, target_object, model) VALUES (?, ?, ?, ?)')
    .run(menuItem, 'action', target, 'ContosoCore');

const addPolicy = (primaryTable: string) =>
  index.db
    .prepare('INSERT INTO security_policies (policy_name, primary_table, model) VALUES (?, ?, ?)')
    .run('ContosoRentPolicy', primaryTable, 'ContosoCore');

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sec-coverage-unknown-'));
  const dir = path.join(tmpDir, 'ContosoCore', 'menu-item-displays');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'ContosoRentOverview.json'),
    JSON.stringify({ name: 'ContosoRentOverview', targetObject: 'ContosoRentEquipmentForm', model: 'ContosoCore' }),
  );
  index = new XppSymbolIndex(':memory:', ':memory:');
  await index.indexMetadataDirectory(tmpDir, 'ContosoCore');
  add('ContosoRentEquipmentForm', 'form');
  add('ContosoRentLookup', 'form');
});

afterEach(async () => {
  index.close?.();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('security coverage of a name the index does not hold', () => {
  it.each([undefined, 'form', 'table', 'menu-item'])('says the coverage is unknown (objectType %s)', async type => {
    const text = await coverage('ContosoRentEquipmentFrom', type);
    expect(text).toContain('"ContosoRentEquipmentFrom" is not in the symbol index: coverage unknown');
    expect(text).toContain('update_symbol_index(filePath=');
    expect(text).not.toContain('No menu items found');
    // No second warning about a table that may not be one.
    expect(text).not.toContain('Row-level security');
  });

  it('still shows row-level security policies stored under the name', async () => {
    addPolicy('ContosoRentMissingTable');
    const text = await coverage('ContosoRentMissingTable');
    expect(text).toContain('ContosoRentPolicy');
    expect(text).toContain('coverage unknown');
  });

  it('answers from the menu item when one targets the name', async () => {
    index.db.prepare("DELETE FROM symbols WHERE type = 'form'").run();
    expect(await coverage('ContosoRentEquipmentForm')).toContain('Exposed via 1 menu item(s)');
  });
});

describe('security coverage of an extension', () => {
  const base = 'ContosoRentEquipmentForm';
  const useBase = (object: string) => `Extensions can't have menu items. Use the base object: ${object}.\n`;
  const noneForClass = (object: string) => `No menu item opens this class extension. Use the base object: ${object}.\n`;

  it.each([undefined, 'form', 'table'])('points to the object it extends (objectType %s)', async type => {
    addExtension(`${base}.ContosoExt`, 'form-extension', base);
    expect(await coverage(`${base}.contosoext`, type)).toBe(useBase(`${base} (form)`));
  });

  it('points from a class extension to the object it extends, not to the class', async () => {
    add('ContosoRentForm_Extension', 'class');
    addExtension('ContosoRentForm_Extension', 'class-extension', base);
    expect(await coverage('ContosoRentForm_Extension', 'class')).toBe(noneForClass(`${base} (form)`));
  });

  it('follows objectType when a form and a table extension share a name', async () => {
    add(base, 'table');
    addExtension(`${base}.ContosoExt`, 'form-extension', base);
    addExtension(`${base}.ContosoExt`, 'table-extension', base);
    expect(await coverage(`${base}.ContosoExt`, 'table')).toBe(useBase(`${base} (table)`));
    expect(await coverage(`${base}.ContosoExt`)).toBe(useBase(`${base} (form)`));
  });

  it.each([
    [undefined, base],
    ['table', `${base} (table)`],
    ['form', `${base} (form)`],
    ['class', base],
  ])('names a type only when it is clear: table or form, objectType %s', async (type, object) => {
    add(base, 'table');
    add('ContosoRent_Extension', 'class');
    addExtension('ContosoRent_Extension', 'class-extension', base);
    expect(await coverage('ContosoRent_Extension', type)).toBe(noneForClass(object));
  });

  it('points from a menu item extension to the menu item', async () => {
    addExtension('ContosoRentOverview.ContosoExt', 'menu-item-display-extension', 'ContosoRentOverview');
    expect(await coverage('ContosoRentOverview.ContosoExt')).toBe(useBase('ContosoRentOverview (menu-item)'));
  });

  it('points from a class extension of a view to the view', async () => {
    add('ContosoRentView', 'view');
    addExtension('ContosoRentView_Extension', 'class-extension', 'ContosoRentView');
    expect(await coverage('ContosoRentView_Extension')).toBe(noneForClass('ContosoRentView'));
  });

  it('points from an extension of a class to the class', async () => {
    add('ContosoRentRun', 'class');
    add('ContosoRentRun_Extension', 'class');
    addExtension('ContosoRentRun_Extension', 'class-extension', 'ContosoRentRun');
    expect(await coverage('ContosoRentRun_Extension')).toBe(noneForClass('ContosoRentRun (class)'));
  });

  it.each([undefined, 'class', 'form'])(
    'answers a class extension that a menu item opens (objectType %s)',
    async type => {
      add('ContosoRentRun', 'class');
      add('ContosoRentRun_Extension', 'class');
      addExtension('ContosoRentRun_Extension', 'class-extension', 'ContosoRentRun');
      addTarget('ContosoRentRunItem', 'ContosoRentRun_Extension');
      const text = await coverage('contosorentrun_extension', type);
      expect(text).toContain('Security coverage for: ContosoRentRun_Extension (class)\n');
      expect(text).toContain('Exposed via 1 menu item(s)');
      expect(text).toContain('ContosoRentRunItem');
    },
  );

  it('names a base object that is not indexed; asking for that one says unknown', async () => {
    addExtension('ContosoRentMissing.ContosoExt', 'form-extension', 'ContosoRentMissing');
    expect(await coverage('ContosoRentMissing.ContosoExt')).toBe(useBase('ContosoRentMissing (form)'));
    expect(await coverage('ContosoRentMissing')).toContain('coverage unknown');
  });

  it('does not point an extension of another kind to a form of the same name', async () => {
    add(base, 'query');
    addExtension(`${base}.ContosoExt`, 'query-extension', base);
    const text = await coverage(`${base}.ContosoExt`);
    expect(text).toContain(`Not available: this extends the query ${base}`);
    expect(text).not.toContain('Use the base object');
  });

  it.each([undefined, 'form'])('names the kind of an extension it does not trace (objectType %s)', async type => {
    addExtension('ContosoRentEntity.ContosoExt', 'data-entity-extension', 'ContosoRentEntity');
    expect(await coverage('ContosoRentEntity.ContosoExt', type)).toContain('extends the data entity ContosoRentEntity');
  });
});

describe('security coverage in an older database', () => {
  it('answers without the menu item table', async () => {
    index.db.exec('DROP TABLE menu_item_targets');
    expect(await coverage('ContosoRentEquipmentFrom')).toContain('coverage unknown');
    expect(await coverage('ContosoRentLookup')).toContain('No menu items found targeting: ContosoRentLookup');
    addExtension('ContosoRentLookup_Extension', 'class-extension', 'ContosoRentLookup');
    expect(await coverage('ContosoRentLookup_Extension')).toContain('Use the base object: ContosoRentLookup (form)');
  });
});

describe('security coverage of an indexed object', () => {
  it('keeps the "none" reply for an object without a menu item', async () => {
    const text = await coverage('ContosoRentLookup');
    expect(text).toContain('No menu items found targeting: ContosoRentLookup');
    expect(text).not.toContain('coverage unknown');
  });

  it('keeps the "none" reply for an object of a type objectType does not take', async () => {
    add('ContosoRentView', 'view');
    expect(await coverage('contosorentview')).toContain('No menu items found targeting: ContosoRentView');
  });

  it.each([
    ['contosorentoverview', 'class', 'ContosoRentOverview (menu-item)'],
    ['contosorentequipmentform', 'table', 'ContosoRentEquipmentForm (form)'],
  ])('answers %s asked for as a %s as what it is', async (name, type, header) => {
    const text = await coverage(name, type);
    expect(text).toContain(`Security coverage for: ${header}`);
    expect(text).toContain('Exposed via 1 menu item(s)');
  });

  it('answers a class that is no extension as a class', async () => {
    add('ContosoRentRun', 'class');
    addTarget('ContosoRentRunItem', 'ContosoRentRun');
    const text = await coverage('ContosoRentRun');
    expect(text).toContain('Security coverage for: ContosoRentRun (class)\n');
    expect(text).toContain('Exposed via 1 menu item(s)');
  });

  it('keeps the type asked for when the name exists in that type too', async () => {
    add('ContosoRentLookup', 'table');
    expect(await coverage('ContosoRentLookup', 'table')).toContain('ContosoRentLookup (table)');
  });
});
