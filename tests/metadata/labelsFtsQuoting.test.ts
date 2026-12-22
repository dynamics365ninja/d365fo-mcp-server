/**
 * labels(action="search") quotes every chunk of the query for FTS5.
 *
 * Only hyphenated chunks used to be quoted. Any other chunk went to FTS5 as syntax:
 * an uppercase NOT/OR/AND/NEAR acted as an operator (so "Do NOT post" returned the
 * labels that do NOT contain "post"), and "What?" or "Note:" raised a syntax error and
 * fell to the LIKE scan, which cannot rank and does not use the index.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';

let index: XppSymbolIndex;
const row = (labelId: string, text: string, comment?: string) => ({
  labelId, labelFileId: 'ContosoExt', model: 'ContosoExt', language: 'en-US', text, comment,
  filePath: 'C:\\pkg\\ContosoExt\\AxLabelFile\\LabelResources\\en-US\\ContosoExt.en-US.label.txt',
});

beforeEach(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  index.bulkAddLabels([
    row('DoNotPost', 'Do not post the journal'),
    row('DoPrint', 'Do print the journal'),
    row('Discount', 'Discount or surcharge'),
    row('Surcharge', 'Surcharge'),
    row('Question', 'What is the posting profile?'),
    row('Note', 'Note: posting is blocked'),
  ]);
});

const ids = (query: string) => index.searchLabels(query).map(r => r.labelId).sort();

describe('searchLabels quotes FTS5 operators as words', () => {
  it('an uppercase NOT is a word, not an exclusion', () => {
    expect(ids('Do NOT post')).toEqual(['DoNotPost']);
  });

  it('an uppercase OR is a word, not a union', () => {
    expect(ids('Discount OR surcharge')).toEqual(['Discount']);
  });
});

describe('searchLabels keeps punctuated queries on the FTS index', () => {
  it('finds "What?" and "Note:" without the LIKE scan', () => {
    const like = vi.spyOn(index as any, 'searchLabelsLike');
    expect(ids('posting profile?')).toEqual(['Question']);
    expect(ids('Note: posting')).toEqual(['Note']);
    expect(like).not.toHaveBeenCalled();
  });

  it('a double quote inside the query does not break the FTS query', () => {
    expect(ids('"Surcharge"')).toEqual(['Discount', 'Surcharge']);
  });

  it('still finds a hyphenated tag as one phrase', () => {
    index.bulkAddLabels([row('Tagged', 'Posting profile', 'TICKET-101')]);
    expect(ids('TICKET-101')).toEqual(['Tagged']);
  });

  it('a chunk of punctuation alone is dropped, not searched', () => {
    expect(ids('Surcharge - ')).toEqual(['Discount', 'Surcharge']);
  });
});
