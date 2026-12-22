/**
 * find_references fallback: the declaring-type source scan honours ownerName.
 *
 * The scan recovers intra-type calls (`this.m(`) from the source of a type that
 * declares the method. It took the first three types declaring a method of that
 * name, whatever ownerName said. For a common name that meant reading three
 * unrelated types, listing their calls as references, and never reading the owner.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';

let dir: string;
let index: XppSymbolIndex;

/** A class file declaring `contosoCalc` and calling it from a method past the 10-line preview. */
function declare(owner: string): void {
  const file = path.join(dir, 'ContosoExt', 'AxClass', `${owner}.xml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    `class ${owner}`,
    '{',
    '    void contosoCalc() {}',
    '    void run()',
    '    {',
    ...Array.from({ length: 12 }, (_, i) => `        // padding ${i}`),
    `        this.contosoCalc(); // call in ${owner}`,
    '    }',
    '}',
  ].join('\n'));
  index.addSymbol({ name: owner, type: 'class', filePath: file, model: 'ContosoExt' } as any);
  index.addSymbol({ name: 'contosoCalc', type: 'method', parentName: owner, filePath: file, model: 'ContosoExt' } as any);
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findrefs-owner-'));
  index = new XppSymbolIndex(path.join(dir, 'symbols.db'), path.join(dir, 'labels.db'));
  // Declared before the owner, so an unscoped LIMIT 3 takes these and never the owner.
  for (const other of ['ContosoAlpha', 'ContosoBeta', 'ContosoGamma', 'ContosoDelta']) declare(other);
  declare('ContosoOwner');
});

afterAll(() => {
  index.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const run = async (args: Record<string, unknown>): Promise<string> =>
  (await findReferencesTool(
    { method: 'tools/call', params: { name: 'find_references', arguments: { targetType: 'method', includeContext: true, ...args } } } as any,
    { symbolIndex: index } as any,
  )).content.map((c: any) => c.text).join('\n');

describe('find_references fallback — source scan with ownerName', () => {
  it('reads the owner, and only the owner', async () => {
    const text = await run({ targetName: 'contosoCalc', ownerName: 'ContosoOwner' });
    expect(text).toContain('call in ContosoOwner');
    for (const other of ['ContosoAlpha', 'ContosoBeta', 'ContosoGamma', 'ContosoDelta']) {
      expect(text).not.toContain(`call in ${other}`);
    }
  });

  it('honours an owner qualified in targetName, in any case', async () => {
    const text = await run({ targetName: 'contosoowner.contosoCalc' });
    expect(text).toContain('call in ContosoOwner');
    expect(text).not.toContain('call in ContosoAlpha');
  });

  it('reads nothing for an owner that does not declare the method', async () => {
    const text = await run({ targetName: 'contosoCalc', ownerName: 'ContosoUnrelated' });
    expect(text).not.toMatch(/call in Contoso/);
  });

  it('without an owner still reads up to three declaring types', async () => {
    const text = await run({ targetName: 'contosoCalc' });
    expect(text.match(/call in Contoso\w+/g)?.length).toBe(3);
  });
});
