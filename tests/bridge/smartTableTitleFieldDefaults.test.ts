/**
 * CreateSmartTable's title-field defaults must give way to the caller's.
 *
 * The pair was defaulted from the first two fields and the caller's `extraProperties`
 * applied afterwards, one key at a time. A create with titleField1=<second field> and
 * no titleField2 therefore wrote that field into both, which xppbp reports as
 * BPErrorTableTitleField2NotDeclared: besides a missing second title field, its check
 * raises the same finding when the two name one field (ignoring case). The reply listed
 * the duplicate under "BP defaults".
 *
 * The bridge only runs on a machine with D365FO installed, so the C# side is held by
 * reading its source (see csharpSource.ts).
 */
import { describe, it, expect } from 'vitest';
import { WRITE_SERVICE_CS, readStripped, methodBody } from './csharpSource';

const body = methodBody(readStripped(WRITE_SERVICE_CS), 'public object CreateSmartTable(');

/** The statements that choose the two defaults, before the caller's properties land. */
const defaults = body.slice(0, body.indexOf('SetAxTableProperty(axTable, kv.Key, kv.Value)'));

describe('CreateSmartTable title-field defaults', () => {
  it.each(['TitleField1', 'TitleField2'])('reads the caller %s before choosing a default', property => {
    expect(defaults).toMatch(new RegExp(`CallerProperty\\(extraProperties, "${property}"\\)`));
  });

  it('never defaults one title field to the field the other one names', () => {
    expect(defaults).toMatch(
      /!string\.Equals\(n, callerTitle1, StringComparison\.OrdinalIgnoreCase\)/,
    );
    expect(defaults).toMatch(
      /!string\.Equals\(n, callerTitle2, StringComparison\.OrdinalIgnoreCase\)/,
    );
  });

  it('does not default a title field the caller set', () => {
    expect(defaults).toMatch(/if \(callerTitle1 == null && /);
    expect(defaults).toMatch(/if \(callerTitle2 == null && /);
  });
});
