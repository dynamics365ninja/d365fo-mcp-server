import { describe, expect, it } from 'vitest';
import { generateSearchSuggestions } from '../../src/utils/suggestionEngine';

describe('suggestions for a search without a match', () => {
  it('offers no longer names and no short term that is part of many names', () => {
    const terms = new Map([['as', []], ['Phase', []]]);
    const offered = generateSearchSuggestions('ContosoEvalPhase', [], terms, 20).map(s => s.query);
    expect(offered).toContain('Phase');
    expect(offered).not.toContain('as');
    expect(offered.filter(q => q.startsWith('ContosoEvalPhase') && /[a-z]$/i.test(q))).toEqual([]);
  });
});
