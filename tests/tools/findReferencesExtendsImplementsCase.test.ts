/**
 * find_references fallback, class targets: extends and implements match the whole
 * name, ignoring case.
 *
 * X++ names are case-insensitive, and the index keeps each class's own spelling of
 * its base and interfaces. `extends_class = ?` missed every subclass that spelled its
 * base differently (the standard application has 7 such subclasses of RunBaseBatch).
 * The implements check was `includes()`: case-sensitive, so a class declaring
 * `contosoIPriced` was dropped after SQL had found it, and a substring, so
 * `ContosoIPricedAudit` counted as implementing `ContosoIPriced`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';

const dirs: string[] = [];
const opened: XppSymbolIndex[] = [];

function tempIndex(): XppSymbolIndex {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd365fo-extends-case-'));
  dirs.push(dir);
  const idx = new XppSymbolIndex(path.join(dir, 'symbols.db'), path.join(dir, 'labels.db'));
  opened.push(idx);
  return idx;
}

afterEach(() => {
  for (const idx of opened) { try { idx.close(); } catch { /* already closed */ } }
  opened.length = 0;
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* locked */ } }
  dirs.length = 0;
});

function cls(idx: XppSymbolIndex, name: string, extendsClass?: string, implementsInterfaces?: string): void {
  idx.addSymbol({
    name, type: 'class', extendsClass, implementsInterfaces,
    filePath: `K:\\ContosoExt\\AxClass\\${name}.xml`, model: 'ContosoExt',
  } as any);
}

const run = async (idx: XppSymbolIndex, args: Record<string, unknown>): Promise<string> =>
  (await findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: { targetType: 'class', ...args } } } as any,
    { symbolIndex: idx } as any,
  )).content[0].text as string;

describe('find_references — extends ignores the case of the declared base', () => {
  it('finds subclasses under every spelling of the base', async () => {
    const idx = tempIndex();
    cls(idx, 'ContosoRunBase');
    cls(idx, 'ContosoJobA', 'ContosoRunBase');
    cls(idx, 'ContosoJobB', 'ContosoRunbase');
    cls(idx, 'ContosoJobC', 'contosoRUNBASE');
    cls(idx, 'ContosoOther', 'ContosoRunBaseHelper');

    const text = await run(idx, { targetName: 'ContosoRunBase' });
    expect(text).toContain('**extends**: 3 reference(s)');
    for (const name of ['ContosoJobA', 'ContosoJobB', 'ContosoJobC']) expect(text).toContain(`**Caller:** ${name}`);
    expect(text).not.toContain('**Caller:** ContosoOther');
  });

  it('answers a mis-cased target too', async () => {
    const idx = tempIndex();
    cls(idx, 'ContosoJobA', 'ContosoRunBase');
    expect(await run(idx, { targetName: 'contosorunbase' })).toContain('**Caller:** ContosoJobA');
  });
});

describe('find_references — implements matches the whole interface name', () => {
  it('keeps a class whose implements list spells the interface in another case', async () => {
    const idx = tempIndex();
    cls(idx, 'ContosoPricedA', undefined, 'ContosoIPriced');
    cls(idx, 'ContosoPricedB', undefined, 'ContosoIAudited, contosoIPriced');

    const text = await run(idx, { targetName: 'ContosoIPriced' });
    expect(text).toContain('**implements**: 2 reference(s)');
    expect(text).toContain('**Caller:** ContosoPricedB');
  });

  it('does not count an interface whose name only contains the target', async () => {
    const idx = tempIndex();
    cls(idx, 'ContosoPricedA', undefined, 'ContosoIPriced');
    cls(idx, 'ContosoAudit', undefined, 'ContosoIPricedAudit');

    const text = await run(idx, { targetName: 'ContosoIPriced' });
    expect(text).toContain('**implements**: 1 reference(s)');
    expect(text).not.toContain('**Caller:** ContosoAudit');
  });

  it('fills the limit with real implementers when look-alikes come first', async () => {
    const idx = tempIndex();
    for (let i = 0; i < 5; i++) cls(idx, `ContosoAlike${i}`, undefined, 'ContosoIAudited, ContosoIPricedAudit');
    cls(idx, 'ContosoPricedA', undefined, 'ContosoIPriced');

    const text = await run(idx, { targetName: 'ContosoIPriced', limit: 3 });
    expect(text).toContain('**Caller:** ContosoPricedA');
  });
});
