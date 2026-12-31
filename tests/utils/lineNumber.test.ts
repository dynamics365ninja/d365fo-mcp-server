import { describe, expect, it } from 'vitest';
import { lineNumber } from '../../src/utils/lineNumber';

describe('lineNumber', () => {
  it('counts the newlines before the offset, whatever the order of the calls', () => {
    const sources = ['', 'a', '\n', 'a\nbb\r\n\nc', 'x\n'.repeat(50)];
    for (let round = 0; round < 2; round++) {
      for (const code of sources) {
        for (let i = code.length; i >= 0; i--) {
          expect(lineNumber(code, i)).toBe(code.slice(0, i).split('\n').length);
        }
      }
    }
  });
});
