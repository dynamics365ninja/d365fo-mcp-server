/**
 * sanitizeFtsQuery keeps letters outside ASCII.
 *
 * It stripped every character `\w` does not match, and `\w` is ASCII-only. So
 * "Přístup" became the tokens "P" and "stup": the first was dropped as a single
 * character and the second searched as a prefix, which found words starting with
 * "stup" and never the description that holds "Přístup". The unicode61 tokenizer
 * indexes these letters (folding the diacritics), so the query must keep them.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

let index: XppSymbolIndex;

beforeAll(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  const sym = (name: string, description?: string) =>
    index.addSymbol({ name, type: 'class', description, filePath: `/${name}.xml`, model: 'ContosoExt' } as any);

  sym('ContosoAccessCheck', 'Přístup k účtu zákazníka');
  sym('ContosoStupRate', 'Stupnice sazeb');
  sym('ContosoQualityCheck', 'Qualität der Lieferung');
});

afterAll(() => index.close());

const names = (query: string) => index.searchSymbols(query, 20).map(s => s.name);

describe('searchSymbols with non-ASCII letters', () => {
  it('finds a description by a word with Czech letters', () => {
    expect(names('Přístup')).toEqual(['ContosoAccessCheck']);
  });

  it('does not split the word into an unrelated prefix', () => {
    expect(names('Přístup')).not.toContain('ContosoStupRate');
  });

  it('matches a word with a letter outside ASCII in the middle', () => {
    expect(names('účtu')).toEqual(['ContosoAccessCheck']);
    expect(names('Qualität Lieferung')).toEqual(['ContosoQualityCheck']);
  });

  it('drops a Czech stop word while a real word remains', () => {
    expect(names('ukaž Přístup')).toEqual(['ContosoAccessCheck']);
  });
});
