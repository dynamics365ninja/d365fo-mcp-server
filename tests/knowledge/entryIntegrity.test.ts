/**
 * KNOWLEDGE_BASE structural integrity gate.
 *
 * Companion to apiSymbols.test.ts (which gates the *content* — do the named
 * AOT types exist) and exampleValidation.test.ts (do the examples pass
 * validate_code). This file gates the *shape* of an entry.
 *
 * Motivating defect: three topics carried `related: ['coc-extensions',
 * 'batch-jobs']` — ids that have never existed. formatDetailed silently drops
 * unresolvable ids via `.filter(Boolean)`, but formatConcise (the DEFAULT
 * output format) prints the raw list, so the model was handed nonexistent
 * topic ids presented as queryable and burned a round trip discovering they
 * return nothing. Nothing anywhere checked this.
 */

import { describe, it, expect } from 'vitest';
import { KNOWLEDGE_BASE } from '../../src/tools/knowledge/xppKnowledge';

describe('KNOWLEDGE_BASE structural integrity', () => {
  const ids = new Set(KNOWLEDGE_BASE.map(e => e.id));

  it('has a non-trivial number of entries', () => {
    // Guards against an import/registry regression making every other
    // assertion in this file vacuously true.
    expect(KNOWLEDGE_BASE.length).toBeGreaterThan(50);
  });

  it('every entry id is unique', () => {
    const seen = new Map<string, number>();
    for (const e of KNOWLEDGE_BASE) seen.set(e.id, (seen.get(e.id) ?? 0) + 1);
    const dupes = [...seen.entries()].filter(([, n]) => n > 1).map(([id]) => id);
    expect(dupes, `duplicate topic ids: ${dupes.join(', ')}`).toEqual([]);
  });

  it('every related: id resolves to a real topic', () => {
    const dangling: string[] = [];
    for (const e of KNOWLEDGE_BASE) {
      for (const rel of e.related ?? []) {
        if (!ids.has(rel)) dangling.push(`${e.id} → ${rel}`);
      }
    }
    expect(
      dangling,
      `\nThese related: ids do not exist. The concise (default) formatter prints ` +
        `them verbatim, so the agent will call get_knowledge with a topic that ` +
        `returns nothing:\n${dangling.join('\n')}`,
    ).toEqual([]);
  });

  it('no entry lists itself as related', () => {
    const selfRefs = KNOWLEDGE_BASE.filter(e => (e.related ?? []).includes(e.id)).map(e => e.id);
    expect(selfRefs).toEqual([]);
  });

  it('every entry has an id, title, summary, keywords and at least one rule', () => {
    const bad: string[] = [];
    for (const e of KNOWLEDGE_BASE) {
      if (!e.id?.trim()) bad.push(`${e.title}: empty id`);
      if (!e.title?.trim()) bad.push(`${e.id}: empty title`);
      if (!e.summary?.trim()) bad.push(`${e.id}: empty summary`);
      if (!e.keywords?.length) bad.push(`${e.id}: no keywords`);
      if (!e.rules?.length) bad.push(`${e.id}: no rules`);
    }
    expect(bad, `\n${bad.join('\n')}`).toEqual([]);
  });

  it('ids are kebab-case', () => {
    // searchKnowledge tokenizes the query; a topic id the agent cannot type
    // back verbatim is a topic it cannot re-request.
    const bad = KNOWLEDGE_BASE.map(e => e.id).filter(id => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id));
    expect(bad, `non-kebab-case ids: ${bad.join(', ')}`).toEqual([]);
  });

  it('keywords are lowercase and non-empty', () => {
    // scoreEntry compares against a lowercased query; an uppercase keyword can
    // never match and is dead weight in the payload.
    const bad: string[] = [];
    for (const e of KNOWLEDGE_BASE) {
      for (const k of e.keywords) {
        if (k !== k.toLowerCase() || !k.trim()) bad.push(`${e.id}: "${k}"`);
      }
    }
    expect(bad, `\n${bad.join('\n')}`).toEqual([]);
  });

  it('every example has a label and code', () => {
    const bad: string[] = [];
    for (const e of KNOWLEDGE_BASE) {
      for (const [i, ex] of (e.examples ?? []).entries()) {
        if (!ex.label?.trim()) bad.push(`${e.id}: examples[${i}] has no label`);
        if (!ex.code?.trim()) bad.push(`${e.id}: examples[${i}] has no code`);
      }
    }
    expect(bad, `\n${bad.join('\n')}`).toEqual([]);
  });

  /**
   * sysextension taught `[ExportMetadataAttribute]` in its first rule and said "There is no
   * ExportMetadataAttribute" six rules later (H-041). A name some rule says does not exist may
   * only appear elsewhere in a sentence that denies it too.
   */
  it('no rule denies a name that another rule or an example uses', () => {
    const NAME = '[\\[`]*([A-Za-z]\\w*[a-z][A-Z]\\w*)';
    const denial = new RegExp(`\\b[Tt]here (?:is|are) (?:no|NO) ${NAME}(?:(?:,| and| or) (?:no )?${NAME})?`, 'g');
    const texts = KNOWLEDGE_BASE.flatMap(e => [
      { at: `${e.id} summary`, text: e.summary },
      ...e.rules.map((text, i) => ({ at: `${e.id} rule ${i}`, text })),
      ...(e.examples ?? []).map(x => ({ at: `${e.id} example "${x.label}"`, text: x.code })),
    ]);
    const sentences = texts.flatMap(({ at, text }) => text.split(/(?<=[.;])\s+|\s—\s|\n/).map(sentence => ({ at, sentence })));
    // Denied for one kind of object only: a warehouse mobile app flow has no FormRun.
    const SCOPED = new Set(['warehouse-mobile-app FormRun']);
    const denied = new Map<string, string>();
    for (const { at, text } of texts) for (const m of text.matchAll(denial)) for (const n of [m[1], m[2]]) if (n && !SCOPED.has(`${at.split(' ')[0]} ${n}`)) denied.set(n, at);
    expect(denied.size).toBeGreaterThan(3);

    const clashes = [...denied].flatMap(([name, at]) => sentences
      .filter(s => new RegExp(`\\b${name}\\b`).test(s.sentence) && !/\b(?:no|not|never|nor|none|without|invented)\b/i.test(s.sentence))
      .map(s => `${at} denies ${name}, ${s.at} uses it: ${s.sentence.slice(0, 120)}`));
    expect(clashes).toEqual([]);
  });

  it('a contract example that declares validate() or initialize() implements the interface that calls it', () => {
    const contracts = KNOWLEDGE_BASE.flatMap(e => e.examples ?? []).filter(x => /\[\s*DataContract(?:Attribute)?\b/.test(x.code));
    expect(contracts.length).toBeGreaterThan(2);
    for (const { label, code } of contracts) {
      if (/public boolean validate\(\)/.test(code)) expect(code, label).toMatch(/implements [^{]*SysOperationValidatable/);
      if (/public void initialize\(\)/.test(code)) expect(code, label).toMatch(/implements [^{]*SysOperationInitializable/);
    }
  });

  /** Each was recommended by one topic; xppc refuses it (scripts/oracles/probes/topic-contradictions-2026-12.ts). */
  it.each([
    ['JoinMode::NotExistsJoin', /\bNotExistsJoin\b/],
    ['menuItemStr()', /\bmenuItemStr\(/],
    ['SecurityRights::hasMenuItemAccess()', /SecurityRights::hasMenuItemAccess/],
    ['SysGlobalObjectCache.set()', /\bset\(owner,|find\(owner, key, value/],
    ['controller methods of print management', /getDocumentName\(|getDocumentTitle\(|getOriginalPrintMgmtPrintSettingDetail/],
    ['PrintMgmtDocType as an enum', /PrintMgmtDocType enum|PrintMgmtDocumentType class/],
    ['return error() as a refusal', /return error\(\) to stop/],
  ])('no topic uses %s', (_name, pattern) => {
    const uses = KNOWLEDGE_BASE.filter(e => pattern.test([e.summary, ...e.rules, ...(e.examples ?? []).map(x => x.code)].join('\n'))).map(e => e.id);
    expect(uses).toEqual([]);
  });

  /**
   * Pairs of rules that said opposite things (H-063). Each was decided by a SysTest or xppc run in
   * a sandbox model, the platform source or Learn on 2026-12-16; the losing wording must not return.
   */
  it.each([
    ['skip* flags do prevent their own cause of a fallback', /Some fallbacks the skip\* flags cannot prevent/],
    ['print settings may be fetched before super()', /not in a declaration initialiser/],
    ['an extension class of static methods may be static', /_Extension — MUST be final$|^Extension class MUST be final$/m],
    ['[SysTestMethod] makes any name a test', /name MUST start with "test"/],
    ['static class methods can be wrapped', /CoC is not possible \(static methods,/],
    ['new batch tasks are not RunBaseBatch classes', /its own RunBaseBatch|new \w+\(\);\s+\/\/ extends RunBaseBatch/],
    ['dimension names are setup', /DimensionAttribute::findByName\('/],
    ['SQL values are parameters', /WHERE [^\n]*'%1'/],
    ['Master is an entity category', /EntityCategory is Reference|Transaction, Parameter'?$|categories: Parameter,/],
    ['configuration keys need no recompilation', /require recompilation|requires deployment\/recompilation|CK are compile-time|Compile-time Feature Toggle/],
    ['selectForUpdate takes no lock under OCC', /promotes it to a pessimistic read/],
    ['real to int is a warning in every topic', /older "compile ERROR" claim/],
  ])('%s', (_decided, losing) => {
    const said = KNOWLEDGE_BASE.filter(e => [e.title, e.summary, ...e.rules, ...(e.examples ?? []).map(x => x.code)].some(t => losing.test(t))).map(e => e.id);
    expect(said).toEqual([]);
  });
});
