import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS } from '../../src/config/settings.js';
import { getLabelPrefix, labelPrefixNote, startsWithWord } from '../../src/utils/labelPrefix.js';

let saved: string | undefined;
beforeEach(() => { saved = process.env.EXTENSION_LABEL_PREFIX; delete process.env.EXTENSION_LABEL_PREFIX; });
afterEach(() => {
  if (saved === undefined) delete process.env.EXTENSION_LABEL_PREFIX;
  else process.env.EXTENSION_LABEL_PREFIX = saved;
});

describe('company label prefix (advisory)', () => {
  it('is a registered, empty-by-default setting', () => {
    const s = SETTINGS.find(x => x.path === 'naming.labelPrefix');
    expect(s?.env).toBe('EXTENSION_LABEL_PREFIX');
    expect((s as { default?: unknown }).default).toBeUndefined();
  });

  it('says nothing when unset', () => {
    expect(getLabelPrefix()).toBe('');
    expect(labelPrefixNote('security-privilege', 'ContosoRentMaintain', 'ABC Receiving maintain')).toBe('');
  });

  describe('with a word configured', () => {
    beforeEach(() => { process.env.EXTENSION_LABEL_PREFIX = ' Acme '; });

    it('warns for a privilege, duty, role and data entity without the word', () => {
      for (const t of ['security-privilege', 'security-duty', 'security-role', 'data-entity']) {
        expect(labelPrefixNote(t, 'ContosoX', 'ABC Rental journal maintain')).toContain('"Acme"');
      }
    });

    it('warns when no label text was given', () => {
      expect(labelPrefixNote('data-entity', 'ContosoRentEntity', undefined)).toContain('no label text');
    });

    it('is quiet when the label starts with the word, in any case, once', () => {
      expect(labelPrefixNote('security-privilege', 'X', 'Acme Rental journal view')).toBe('');
      expect(labelPrefixNote('data-entity', 'X', 'acme equipment rental')).toBe('');
    });

    it('does not treat a longer word as the prefix', () => {
      expect(startsWithWord('Acmeville stuff', 'Acme')).toBe(false);
      expect(labelPrefixNote('data-entity', 'X', 'Acmeville stuff')).not.toBe('');
    });

    it('compares on the original text, so length-changing case folds do not shift the boundary', () => {
      process.env.EXTENSION_LABEL_PREFIX = 'İstanbul';
      expect(startsWithWord('İstanbul Rental maintain', 'İstanbul')).toBe(true);
      expect(startsWithWord('Acme.Rental', 'Acme')).toBe(true);
      expect(startsWithWord('Acme', 'Acme')).toBe(true);
      expect(startsWithWord('A.me Rental', 'A.me')).toBe(true);
      expect(startsWithWord('Axme Rental', 'A.me')).toBe(false);
    });

    it('does not judge a label that is not text', () => {
      expect(labelPrefixNote('data-entity', 'X', { text: 'Rental' })).toBe('');
      expect(labelPrefixNote('data-entity', 'X', 42)).toBe('');
    });

    it('leaves an @Ref label and every other object type alone', () => {
      expect(labelPrefixNote('security-privilege', 'X', '@ContosoExt:RentMaintain')).toBe('');
      for (const t of ['table', 'form', 'enum', 'edt', 'menu-item-display', 'class']) {
        expect(labelPrefixNote(t, 'X', 'Receiving')).toBe('');
      }
    });
  });
});
