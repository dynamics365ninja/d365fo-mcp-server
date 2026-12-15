/**
 * Provenance gate unit tests — the rules of auditSources/checkSource on
 * synthetic entries. The live KNOWLEDGE_BASE run is in
 * tests/knowledge/entrySources.test.ts.
 */

import { describe, it, expect } from 'vitest';
import { auditSources, checkSource } from '../../src/eval/audit/knowledgeSources';
import type { KnowledgeEntry, KnowledgeSource } from '../../src/tools/knowledge/xppKnowledge';

function entry(id: string, sources?: KnowledgeSource[]): KnowledgeEntry {
  return { id, title: id, keywords: [], summary: 's', rules: ['r'], ...(sources ? { sources } : {}) };
}

const exists = (p: string): boolean => p === 'src/real.ts';
const LEARN = 'https://learn.microsoft.com/en-us/dynamics365/fin-ops-core/dev-itpro/dev-ref/xpp-operator-precedence';

describe('auditSources', () => {
  it('passes a sourced entry and a grandfathered one', () => {
    const base = [entry('a', [{ kind: 'code', path: 'src/real.ts' }]), entry('b')];
    expect(auditSources(base, ['b'], exists)).toEqual([]);
  });

  it('fails a new entry without sources', () => {
    const problems = auditSources([entry('new-topic')], [], exists);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^new-topic: no sources/);
  });

  it('fails a new entry with an empty sources array', () => {
    expect(auditSources([entry('new-topic', [])], [], exists)[0]).toMatch(/no sources/);
  });

  it('fails a grandfathered id that gained sources (the list only shrinks)', () => {
    const base = [entry('a', [{ kind: 'code', path: 'src/real.ts' }])];
    expect(auditSources(base, ['a'], exists)).toEqual([
      'grandfather list: "a" now has sources. Remove it from the list',
    ]);
  });

  it('fails a grandfathered id that no longer exists', () => {
    expect(auditSources([], ['gone'], exists)).toEqual([
      'grandfather list: "gone" is not a knowledge entry. Remove it from the list',
    ]);
  });

  it('fails an unsorted or duplicated list', () => {
    const base = [entry('a'), entry('b')];
    expect(auditSources(base, ['b', 'a'], exists)).toContain('grandfather list: ids must be sorted');
    expect(auditSources(base, ['a', 'a', 'b'], exists)).toContain('grandfather list: contains duplicate ids');
  });
});

describe('checkSource', () => {
  const check = (s: unknown) => checkSource(s as KnowledgeSource, 'x.sources[0]', exists);

  it('accepts every well-formed kind', () => {
    expect(check({ kind: 'xppc', version: '7.0.8358.21', date: '2026-12-12', note: 'compiles' })).toEqual([]);
    expect(check({ kind: 'runtime', platform: '10.0.2919.42', date: '2026-12-12' })).toEqual([]);
    expect(check({ kind: 'learn', url: LEARN, msDate: '2026-12-09' })).toEqual([]);
    expect(check({ kind: 'learn', url: LEARN })).toEqual([]);
    expect(check({ kind: 'code', path: 'src/real.ts' })).toEqual([]);
  });

  it('rejects a Learn url on another host', () => {
    expect(check({ kind: 'learn', url: 'https://example.com/xpp' })[0]).toMatch(/must start with https:\/\/learn\.microsoft\.com\//);
    expect(check({ kind: 'learn', url: 'http://learn.microsoft.com/x' })).toHaveLength(1);
  });

  it('rejects dates that are not ISO YYYY-MM-DD or not real', () => {
    expect(check({ kind: 'xppc', version: '7.0.8358.21', date: '12/12/2026' })).toHaveLength(1);
    expect(check({ kind: 'runtime', platform: '10.0.2919.42', date: '2026-02-30' })).toHaveLength(1);
    expect(check({ kind: 'learn', url: LEARN, msDate: '2026-12-09T00:00:00Z' })).toHaveLength(1);
  });

  it('rejects malformed versions and empty notes', () => {
    expect(check({ kind: 'xppc', version: 'latest', date: '2026-12-12' })).toHaveLength(1);
    expect(check({ kind: 'runtime', platform: '', date: '2026-12-12' })).toHaveLength(1);
    expect(check({ kind: 'xppc', version: '7.0.8358.21', date: '2026-12-12', note: ' ' })).toHaveLength(1);
  });

  it('rejects a code path that is missing, absolute or escapes the repo', () => {
    expect(check({ kind: 'code', path: 'src/missing.ts' })[0]).toMatch(/does not exist/);
    expect(check({ kind: 'code', path: '../outside.ts' })[0]).toMatch(/repo-relative/);
    expect(check({ kind: 'code', path: 'C:/repo/src/real.ts' })[0]).toMatch(/repo-relative/);
    expect(check({ kind: 'code', path: 'src\\real.ts' })[0]).toMatch(/repo-relative/);
  });

  it('rejects an unknown kind', () => {
    expect(check({ kind: 'memory' })[0]).toMatch(/unknown source kind "memory"/);
  });
});
