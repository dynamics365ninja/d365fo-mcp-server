/**
 * run_bp_check: findings the baseline already knew can be listed (showKnown=true), and a rule that
 * xppbp prints only as a tally ("BPIndentationError: 1") gets its element path whenever the output
 * carries one, and says plainly when it does not.
 */

import { describe, expect, it } from 'vitest';
import {
  bpFindingKey, describeBpDelta, knownBpFindings, parseBpFindings, renderFindingsSection,
} from '../../src/tools/sdlc/runBpCheck';

const DETAIL =
  'BestPractices Warning: AxClass dynamics://Class/ContosoWidget/Method/run: [(6,5),(8,6)]: ' +
  "BPXmlDocNoDocumentationComments: No XML documentation headers are provided for 'ContosoWidget.run'.";

const delta = (fresh: ReturnType<typeof parseBpFindings>, knownCount: number) =>
  ({ fresh, knownCount, hadBaseline: true, file: 'C:\\data\\.warning-baseline.json' });

describe('describeBpDelta / knownBpFindings', () => {
  const all = parseBpFindings(
    [
      DETAIL,
      'BestPractices Warning: AxForm dynamics://Form/ContosoPage/FormDesign/Design: [(1,1)]: BPErrorFormDesignPattern: pattern is missing.',
    ].join('\n'),
  );
  const fresh = [all[1]];
  const freshKeys = new Set(fresh.map(bpFindingKey));

  it('lists only the new findings by default, and says how to see the known ones', () => {
    const text = describeBpDelta(delta(fresh, 1));
    expect(text).toContain('1 new, 1 known');
    expect(text).toContain('pass showKnown=true to list them');
    expect(text).toContain('dynamics://Form/ContosoPage/FormDesign/Design');
    expect(text).not.toContain('dynamics://Class/ContosoWidget/Method/run');
  });

  it('with showKnown, lists the known ones too — with path and message', () => {
    const known = knownBpFindings(all, freshKeys);
    expect(known).toHaveLength(1);
    const text = describeBpDelta(delta(fresh, 1), known);
    expect(text).toContain('Known findings (already reported):');
    expect(text).toContain('path: dynamics://Class/ContosoWidget/Method/run');
    expect(text).toContain("No XML documentation headers are provided for 'ContosoWidget.run'.");
    expect(text).not.toContain('pass showKnown=true');
  });

  it('knownBpFindings drops duplicates and the new ones', () => {
    expect(knownBpFindings([...all, ...all], freshKeys)).toHaveLength(1);
    expect(knownBpFindings(all, new Set(all.map(bpFindingKey)))).toEqual([]);
  });
});

describe('a rule printed only as a tally', () => {
  it('takes its path from a line of the output that names the rule and a dynamics:// URI', () => {
    const output = [
      'BPIndentationError: 1',
      'Form dynamics://Form/ContosoPage/Method/DataSource/ContosoSource/Method/init: [(3,1)] BPIndentationError: Wrong indentation.',
    ].join('\n');
    const findings = parseBpFindings(output);
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('dynamics://Form/ContosoPage/Method/DataSource/ContosoSource/Method/init');
    expect(findings[0].tallyOnly).toBeUndefined();
    expect(renderFindingsSection(output)).toContain('path: dynamics://Form/ContosoPage/Method/DataSource/ContosoSource/Method/init');
  });

  it('never leaves a bare "(1)": a count with no path is labelled as such', () => {
    const findings = parseBpFindings('BPIndentationError: 3');
    expect(findings).toHaveLength(1);
    expect(findings[0].tallyOnly).toBe(true);
    const text = describeBpDelta(delta(findings, 0));
    expect(text).toContain('BPIndentationError');
    expect(text).toContain('3 occurrence(s)');
    expect(text).toContain('no element path');
    expect(text).not.toMatch(/BPIndentationError[^\n]*\(3\)/);
  });

  // Live: a line of BPErrorUnknownLabel gives the object and the message, not the rule.
  it('gives the lines without a rule to the one rule that was only counted', () => {
    const line = (name: string) => `BestPractices Warning: AxEnum dynamics://Enum/${name}: Unknown label '@Contoso:A'.`;
    const one = parseBpFindings(`${line('ContosoA')}\n\nBPErrorUnknownLabel: 1`);
    expect(one).toMatchObject([{ moniker: 'BPErrorUnknownLabel', path: 'dynamics://Enum/ContosoA', message: "Unknown label '@Contoso:A'." }]);
    expect(one[0].tallyOnly).toBeUndefined();
    // The same object with a finding that does name its rule.
    expect(parseBpFindings(`BestPractices Warning: AxEnum dynamics://Enum/ContosoA: BPEnumTooLong: x.\n${line('ContosoA')}\nBPEnumTooLong: 1\nBPErrorUnknownLabel: 1`).map(f => [f.moniker, f.tallyOnly]))
      .toEqual([['BPEnumTooLong', undefined], ['BPErrorUnknownLabel', undefined]]);
    const two = parseBpFindings(`${line('ContosoA')}\n${line('ContosoB')}\n\nBPErrorUnknownLabel: 1\nBPIndentationError: 1`);
    expect(two.map(f => f.moniker)).toEqual([null, null]); // two findings, not two counts and two lines
    // The same line is the same finding, whatever else the run counted.
    expect(bpFindingKey(two[0])).toBe(bpFindingKey(one[0]));
    expect(parseBpFindings(`${line('ContosoA')}\n\nBPErrorUnknownLabel: 2\nBPIndentationError: 1`).map(f => f.tallyOnly)).toEqual([true, true]);
    expect(renderFindingsSection(`${line('ContosoA')}\n${line('ContosoB')}\nBPErrorUnknownLabel: 1\nBPIndentationError: 1`))
      .toContain("dynamics://Enum/ContosoB (one of BPErrorUnknownLabel, BPIndentationError): Unknown label");
  });

  it('keeps a tally the detail lines already cover out of the list (no double report)', () => {
    const findings = parseBpFindings([DETAIL, 'BPXmlDocNoDocumentationComments: 1'].join('\n'));
    expect(findings).toHaveLength(1);
    expect(findings[0].path).toBe('dynamics://Class/ContosoWidget/Method/run');
  });
});

describe('tally-only findings recover paths by whole moniker and keep distinct messages', () => {
  it('a rule does not take the lines of a longer rule that contains its name', () => {
    const out = [
      'BPDeprecatedClass: 1',
      'BestPractices Warning: AxClass dynamics://Class/ContosoWidget/Method/run: BPDeprecatedClassMethod: other rule.',
    ].join('\n');
    const f = parseBpFindings(out).filter(x => x.moniker === 'BPDeprecatedClass');
    expect(f.every(x => !x.path)).toBe(true);
    expect(f[0].tallyOnly).toBe(true);
  });

  it('several findings of one rule on one element are all kept', () => {
    const out = [
      'BPIndentationError: 2',
      'dynamics://Class/ContosoWidget/Method/run BPIndentationError: line one is off',
      'dynamics://Class/ContosoWidget/Method/run BPIndentationError: line two is off',
    ].join('\n');
    const f = parseBpFindings(out).filter(x => x.moniker === 'BPIndentationError' && x.path);
    expect(f).toHaveLength(2);
  });
});
