/**
 * add-part checks the menu item that opens the part, as the security writers check the
 * duty or privilege they reference. A part is opened through a DISPLAY menu item:
 * - found as a display menu item: written without a note
 * - found only as an action or output menu item: refused, nothing written
 * - not in the index while display menu items are indexed: written, with a warning
 *   (it may come later in the same batch, but a typo gives exactly this)
 * - the index holds no display menu items at all: written, with a "could not verify" note
 */
import { describe, it, expect } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { partMenuItemCheck } from '../../src/tools/write/ops/form/parts';

function index(items: Array<[string, string]>) {
  const idx = new XppSymbolIndex(':memory:', ':memory:');
  for (const [name, type] of items) {
    idx.addSymbol({ name, type, filePath: `/x/${name}.xml`, model: 'ContosoExt' } as any);
  }
  return idx;
}

describe('add-part menu item check', () => {
  it('passes a display menu item, case-insensitively', () => {
    const r = partMenuItemCheck(index([['ContosoRentFactBox', 'menu-item-display']]), 'contosorentfactbox');
    expect(r).toEqual({ note: '' });
  });

  it('refuses a name that is only an action or output menu item', () => {
    const r = partMenuItemCheck(index([
      ['ContosoRentFactBox', 'menu-item-display'],
      ['ContosoRentPost', 'menu-item-action'],
    ]), 'ContosoRentPost');
    expect(r.refusal).toContain('action menu item');
    expect(r.refusal).toContain('display menu item');
  });

  it('warns about a name the index does not have', () => {
    const r = partMenuItemCheck(index([['ContosoRentFactBox', 'menu-item-display']]), 'ContosoRentFactBx');
    expect(r.refusal).toBeUndefined();
    expect(r.note).toContain('No display menu item named "ContosoRentFactBx"');
  });

  it('says it could not check when no display menu items are indexed', () => {
    const r = partMenuItemCheck(index([['CustTable', 'table']]), 'ContosoRentFactBox');
    expect(r.refusal).toBeUndefined();
    expect(r.note).toContain('Could not verify');
  });
});
