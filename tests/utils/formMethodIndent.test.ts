/**
 * Form methods are indented by the depth of the element that holds them, the way Visual Studio
 * writes them: form-level 4 spaces, data-source / control level 8, data-source-field level 12.
 * Signature, doc comment and braces share the level; the body is one deeper.
 */

import { describe, expect, it, vi } from 'vitest';
import { methodBaseDepth, xppMethodSourceForXml } from '../../src/utils/xppFormat';
import { ensureXppDocComment } from '../../src/utils/xppDocGen';

const SOURCE = [
  'public void init()',
  '{',
  'super();',
  'if (true)',
  '{',
  'info("x");',
  '}',
  '}',
].join('\n');

const forMethod = (objectType: string, methodName: string) =>
  xppMethodSourceForXml(ensureXppDocComment(SOURCE), methodBaseDepth(objectType, methodName));

describe('methodBaseDepth', () => {
  it('is 1 for anything that is not a form', () => {
    expect(methodBaseDepth('class', 'init')).toBe(1);
    expect(methodBaseDepth('table-extension', 'DataSource.init')).toBe(1);
  });

  it('counts the segments of a form method name', () => {
    expect(methodBaseDepth('form', 'init')).toBe(1);
    expect(methodBaseDepth('form', 'PurchTable.init')).toBe(2);
    expect(methodBaseDepth('form', 'OkButton.clicked')).toBe(2);
    expect(methodBaseDepth('form', 'PurchTable.Name.modified')).toBe(3);
    expect(methodBaseDepth('form', 'a.b.c.d')).toBe(3);
  });
});

describe('form method source indentation', () => {
  it('form-level method: doc comment, signature and braces at 4, body at 8', () => {
    expect(forMethod('form', 'init').split('\n').slice(0, 8)).toEqual([
      '    /// <summary>',
      '    /// Initializes a new instance of the class.',
      '    /// </summary>',
      '    public void init()',
      '    {',
      '        super();',
      '        if (true)',
      '        {',
    ]);
  });

  it('data-source method: everything one level deeper — 8 for signature and doc, 12 for the body', () => {
    const lines = forMethod('form', 'PurchTable.init').split('\n');
    expect(lines[0]).toBe('        /// <summary>');
    expect(lines[3]).toBe('        public void init()');
    expect(lines[4]).toBe('        {');
    expect(lines[5]).toBe('            super();');
    expect(lines[7]).toBe('            {');
    expect(lines[8]).toBe('                info("x");');
    expect(lines[10]).toBe('        }');
    // No line of the method starts at the old, form-level indent.
    expect(lines.filter(l => l.trim() !== '').every(l => l.startsWith('        '))).toBe(true);
  });

  it('data-source field method: 12 for signature and doc, 16 for the body', () => {
    const lines = forMethod('form', 'PurchTable.Name.modified').split('\n');
    expect(lines[3]).toBe('            public void init()');
    expect(lines[5]).toBe('                super();');
  });

  it('the doc comment and the body never disagree about the level', () => {
    for (const name of ['init', 'PurchTable.init', 'PurchTable.Name.modified']) {
      const lines = forMethod('form', name).split('\n').filter(l => l.trim() !== '');
      const signatureIndent = lines.find(l => l.includes('public void init()'))!.match(/^ */)![0].length;
      const docIndent = lines[0].match(/^ */)![0].length;
      expect(docIndent).toBe(signatureIndent);
    }
  });

  it('a class method is unchanged: still one level in', () => {
    expect(forMethod('class', 'init').split('\n')[3]).toBe('    public void init()');
  });
});

describe('what the bridge is handed', () => {
  it('a data-source add-method reaches the bridge at the data-source level; a form method at the form level', async () => {
    const { bridgeAddMethod } = await import('../../src/bridge/bridgeAdapter');
    const addMethod = vi.fn(async () => ({ success: true, api: 'IMetadataProvider.Update()' }));
    const bridge: any = { isReady: true, metadataAvailable: true, addMethod };

    await bridgeAddMethod(bridge, 'form', 'ContosoForm', 'ContosoSource.init', SOURCE);
    await bridgeAddMethod(bridge, 'form', 'ContosoForm', 'init', SOURCE);
    await bridgeAddMethod(bridge, 'class', 'ContosoClass', 'init', SOURCE);

    const passed = (call: number) => (addMethod.mock.calls[call] as unknown[])[3] as string;
    expect(passed(0).split('\n')[3]).toBe('        public void init()');
    expect(passed(1).split('\n')[3]).toBe('    public void init()');
    expect(passed(2).split('\n')[3]).toBe('    public void init()');
    // The doc comment the writer adds sits on the signature's level, not at a fixed 4.
    expect(passed(0).split('\n')[0]).toBe('        /// <summary>');
  });
});
