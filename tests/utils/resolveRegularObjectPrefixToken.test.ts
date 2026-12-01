/**
 * resolveRegularObjectPrefixToken tests.
 *
 * Factored out of applyObjectPrefix's "regular objects" branch so callers can
 * compute the literal token the current EXTENSION_PREFIX resolves to for a new
 * regular object name, without duplicating the underscore-style-vs-PascalCase
 * branching logic.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { resolveRegularObjectPrefixToken, resolveObjectPrefix, applyObjectPrefix } from '../../src/utils/modelClassifier';

const originalPrefix = process.env.EXTENSION_PREFIX;

afterEach(() => {
  if (originalPrefix === undefined) delete process.env.EXTENSION_PREFIX;
  else process.env.EXTENSION_PREFIX = originalPrefix;
});

describe('resolveRegularObjectPrefixToken', () => {
  it('returns "" when EXTENSION_PREFIX is not configured', () => {
    delete process.env.EXTENSION_PREFIX;
    expect(resolveRegularObjectPrefixToken()).toBe('');
  });

  it('returns the PascalCase prefix as-is for a normal prefix', () => {
    process.env.EXTENSION_PREFIX = 'ContosoDemo';
    expect(resolveRegularObjectPrefixToken()).toBe('ContosoDemo');
  });

  it('capitalizes a lowercase-first prefix (matches applyObjectPrefix\'s own capitalisation)', () => {
    process.env.EXTENSION_PREFIX = 'contosoDemo';
    expect(resolveRegularObjectPrefixToken()).toBe('ContosoDemo');
  });

  it('keeps the trailing underscore for underscore-style prefixes', () => {
    process.env.EXTENSION_PREFIX = 'XY_';
    expect(resolveRegularObjectPrefixToken()).toBe('XY_');
  });

  it('matches the literal token applyObjectPrefix actually prepends to a regular object name', () => {
    for (const prefix of ['ContosoDemo', 'Demo', 'XY_', 'Contoso']) {
      process.env.EXTENSION_PREFIX = prefix;
      const token = resolveRegularObjectPrefixToken();
      const named = applyObjectPrefix('MyTable', resolveObjectPrefix(''));
      expect(named.startsWith(token)).toBe(true);
    }
  });
});
