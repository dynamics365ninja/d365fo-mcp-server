/**
 * "No evidence" must never read as "clean": each way a build, a BP check or a
 * SysTest can look green without proving anything is pinned here.
 */
import { describe, expect, it } from 'vitest';
import { judgeBp, judgeBuild, judgeSysTests } from '../../src/eval/evidence';
import { describeBpDelta, parseBpFindings } from '../../src/tools/sdlc/runBpCheck';

const BUILD_OK = '✅ Build succeeded (xppc, full build, 92s)\n\nModel: ContosoExt\n';
const XPPBP_LINE =
  'BestPractices Warning: AxTable dynamics://Table/ContosoEvalAsset: BPErrorTableMissingFormRef: Table has no FormRef.';
const delta = (known: number, lines: string[]) =>
  `⚠️ BP Check completed with issues\n\n${describeBpDelta({
    fresh: parseBpFindings(lines.join('\n')), knownCount: known, hadBaseline: true, file: 'bp-baseline.json',
  })}`;

describe('judgeBuild', () => {
  it('accepts a successful full build, with or without warnings', () => {
    expect(judgeBuild(BUILD_OK).ok).toBe(true);
    expect(judgeBuild('⚠️ Build succeeded with warnings (xppc, full build, switched from incremental, 80s)').ok)
      .toBe(true);
  });

  it.each([
    '❌ Build FAILED (xppc, full build, 40s)',
    '❌ Compiled; form pattern errors a pipeline build rejects (xppc, full build, 40s)',
    'Compile Fatal Error: model not found',
    '⚠️ Build succeeded; form pattern errors (xppc, full build, 40s)',
    '⚠️ Build succeeded; OData actions missing (xppc, full build, 40s)',
  ])('fails on %s', log => {
    expect(judgeBuild(log).ok).toBe(false);
  });

  it.each([
    ['no log', undefined],
    ['an incremental build', '✅ Build succeeded (xppc, incremental, 12s)'],
    ['a build still running', '⏳ Build still running (job 4)'],
  ])('knows nothing from %s', (_name, log) => {
    expect(judgeBuild(log).ok).toBeNull();
  });

  it('ignores the best-practice section when judging the compile', () => {
    const reply = `${BUILD_OK}\n--- Best practices (bpCheck=true) ---\n❌ BP Check did NOT run`;

    expect(judgeBuild(reply).ok).toBe(true);
  });
});

describe('judgeBp', () => {
  it('passes a completed check with no finding', () => {
    expect(judgeBp('✅ BP Check passed\n\nModel: ContosoExt').ok).toBe(true);
    expect(judgeBp('✅ BP Check: no new findings\n\nBP findings: 0 new, 0 known').ok).toBe(true);
  });

  it('fails on a raw xppbp finding unless the task allows its moniker', () => {
    const reply = `⚠️ BP Check completed with issues\n\n${XPPBP_LINE}`;

    expect(judgeBp(reply)).toMatchObject({ ok: false });
    expect(judgeBp(reply, { allow: ['BPErrorTableMissingFormRef'] }).ok).toBe(true);
  });

  it('reads the new-findings listing the tool returns once a baseline exists', () => {
    const reply = delta(0, [XPPBP_LINE]);
    const result = judgeBp(reply);

    expect(result.ok).toBe(false);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toContain('BPErrorTableMissingFormRef');
    expect(judgeBp(reply, { allow: ['BPErrorTableMissingFormRef'] }).ok).toBe(true);
  });

  it('ignores findings on the SysTest classes the repo deploys', () => {
    const reply = delta(0, [
      'BestPractices Warning: AxClass dynamics://Class/ContosoEvalBatchTest: BPXmlDocNoDocumentationComments: No doc.',
    ]);

    expect(judgeBp(reply, { ignoreObjects: ['ContosoEvalBatchTest'] }).ok).toBe(true);
  });

  // The xppbp part of the entity-security build reply of 2026-12-01, verbatim. The
  // task was scored pass: the first finding's rule name has no BP prefix.
  const NON_BP_LINES = [
    '5 elements processed.',
    "BestPractices Warning: AxDataEntityView dynamics://DataEntityView/ContosoEvalSyncCustomerEntity: DataEntityDuplicateLabelCheck: The data entity 'ContosoEvalSyncCustomerEntity' uses the same label value as the following data entities: CustCustomerEntity",
    'BestPractices Warning: AxTable dynamics://Table/ContosoEvalSyncCustomer: BPErrorDeveloperDocumentationNotDefined: The mandatory property DeveloperDocumentation is not specified.',
    'BestPractices Warning: AxTable dynamics://Table/ContosoEvalSyncCustomer: BPErrorTableMissingFormRef: No form ref is specified.',
    '',
    'BPErrorDeveloperDocumentationNotDefined: 1',
    'BPErrorTableMissingFormRef: 1',
    'DataEntityDuplicateLabelCheck: 1',
    '',
    'Warnings: 3',
    'Errors: 0',
  ];
  const NON_BP_REPLY = ['⚠️ BP Check completed with issues', '', ...NON_BP_LINES].join('\n');
  const ALLOWED = ['BPErrorTableMissingFormRef', 'BPErrorDeveloperDocumentationNotDefined'];

  it('fails on a finding whose rule name has no BP prefix', () => {
    const result = judgeBp(NON_BP_REPLY, { allow: ALLOWED });

    expect(result.ok).toBe(false);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toContain('DataEntityDuplicateLabelCheck');
  });

  it('lets a task allow such a rule, in the raw reply and in the new-findings listing', () => {
    const allow = [...ALLOWED, 'DataEntityDuplicateLabelCheck'];

    expect(judgeBp(NON_BP_REPLY, { allow }).ok).toBe(true);
    expect(judgeBp(delta(0, NON_BP_LINES), { allow }).ok).toBe(true);
    expect(judgeBp(delta(0, NON_BP_LINES), { allow: ALLOWED }).findings).toHaveLength(1);
  });

  it('knows nothing when xppbp counted more findings than could be read', () => {
    const reply = `⚠️ BP Check completed with issues\n\n${XPPBP_LINE}\n\nWarnings: 2\nErrors: 0`;

    expect(judgeBp(reply, { allow: ['BPErrorTableMissingFormRef'] }).ok).toBeNull();
  });

  it('counts a tally that stands in for unnamed detail lines by its number', () => {
    const unnamed = "BestPractices Warning: AxClass dynamics://Class/ContosoEvalHandler/Method/run: [(1,1),(1,2)]: The parameter '_e' is not used.";
    const reply = [
      '⚠️ BP Check completed with issues', '', unnamed, unnamed, '',
      'BPParameterNotUsed: 2', '', 'Warnings: 2', 'Errors: 0', '',
      // A later section of the build reply: its totals are not xppbp's.
      '--- Database sync (dbSync) ---', 'Warnings: 40',
    ].join('\n');

    expect(judgeBp(reply, { allow: ['BPParameterNotUsed'] }).ok).toBe(true);
  });

  it.each([
    ['no report', undefined],
    ['a check that did not run', '❌ BP Check did NOT run — nothing was verified.'],
    ['a check the build could not start', '⚠️ bpCheck requested but could not run: boom'],
    ['an uncompiled model', '⚠️ BP clean, NOT compiled'],
    ['a summary only', '--- Best practices (bpCheck=true) — summary ---\n✅ BP Check passed'],
    ['hidden known findings', delta(2, [])],
    ['issues it cannot read', '⚠️ BP Check completed with issues\n\nErrors: 3'],
    ['an unrelated text', 'Build output'],
  ])('knows nothing from %s', (_name, reply) => {
    expect(judgeBp(reply).ok).toBeNull();
  });
});

describe('judgeSysTests', () => {
  const passed = '✅ Tests passed\n\nClass: ContosoEvalBatchTest\nModel: ContosoExt';
  const failed = '❌ Tests FAILED\n\nClass: ContosoEvalBatchTest\nContosoEvalBatchTest::testSize failed: Expected 30';

  it('passes only when every class is named in a passing run', () => {
    expect(judgeSysTests(['ContosoEvalBatchTest'], [passed]).ok).toBe(true);
    expect(judgeSysTests(['ContosoEvalBatchTest', 'ContosoEvalLogicTest'], [passed]).ok).toBeNull();
    expect(judgeSysTests(['ContosoEvalBatchTest'], []).ok).toBeNull();
  });

  it('fails on a failing run even when another class has no run', () => {
    const result = judgeSysTests(['ContosoEvalBatchTest', 'ContosoEvalLogicTest'], [failed]);

    expect(result.ok).toBe(false);
    expect(result.failures[0]).toContain('Expected 30');
  });
});
