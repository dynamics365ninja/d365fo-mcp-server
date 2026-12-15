/**
 * Knowledge provenance gate (`sources` on KnowledgeEntry).
 *
 * Every entry must say where its rules were verified: an xppc compile probe, a
 * runtime probe, a Learn page or the repo code that enforces the rule. Entries
 * written before the field existed are grandfathered by
 * eval/knowledge-sources.grandfathered.json, a sorted array of entry ids that
 * may only shrink: an id there must still exist and must still lack sources.
 *
 * Pure on purpose (the file system is passed in as `pathExists`), so it
 * unit-tests without a repo checkout and the CLI and vitest share one rule set.
 */

import type { KnowledgeEntry, KnowledgeSource } from '../../tools/knowledge/xppKnowledge.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^\d+(\.\d+){1,3}$/;
const LEARN_PREFIX = 'https://learn.microsoft.com/';

function isIsoDate(value: unknown): boolean {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

function isNonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Problems with one source, each prefixed with where it sits. */
export function checkSource(
  source: KnowledgeSource,
  where: string,
  pathExists: (repoRelative: string) => boolean,
): string[] {
  const out: string[] = [];
  const s = source as Record<string, unknown>;
  const optionalNote = (): void => {
    if (s.note !== undefined && !isNonEmpty(s.note)) out.push(`${where}: note, when given, must be non-empty text`);
  };
  switch (s.kind) {
    case 'xppc':
      if (typeof s.version !== 'string' || !VERSION.test(s.version)) out.push(`${where}: xppc version "${String(s.version)}" is not a version number such as 7.0.8358.21`);
      if (!isIsoDate(s.date)) out.push(`${where}: date "${String(s.date)}" is not an ISO date YYYY-MM-DD`);
      optionalNote();
      break;
    case 'runtime':
      if (typeof s.platform !== 'string' || !VERSION.test(s.platform)) out.push(`${where}: runtime platform "${String(s.platform)}" is not a version number such as 10.0.2919.42`);
      if (!isIsoDate(s.date)) out.push(`${where}: date "${String(s.date)}" is not an ISO date YYYY-MM-DD`);
      optionalNote();
      break;
    case 'learn':
      if (typeof s.url !== 'string' || !s.url.startsWith(LEARN_PREFIX) || /\s/.test(s.url)) out.push(`${where}: learn url "${String(s.url)}" must start with ${LEARN_PREFIX}`);
      if (s.msDate !== undefined && !isIsoDate(s.msDate)) out.push(`${where}: msDate "${String(s.msDate)}" is not an ISO date YYYY-MM-DD`);
      break;
    case 'code': {
      const p = s.path;
      if (!isNonEmpty(p)) {
        out.push(`${where}: code path is empty`);
      } else if (p.includes('\\') || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.split('/').includes('..')) {
        out.push(`${where}: code path "${p}" must be repo-relative with forward slashes`);
      } else if (!pathExists(p)) {
        out.push(`${where}: code path "${p}" does not exist in the repo`);
      }
      break;
    }
    default:
      out.push(`${where}: unknown source kind "${String(s.kind)}" (xppc, runtime, learn or code)`);
  }
  return out;
}

/**
 * Every problem in the provenance of `base`. Empty means the gate passes.
 *
 * - an entry outside the grandfather list needs at least one source;
 * - a listed id must exist and must still have no sources (so the list only shrinks);
 * - the list is sorted and free of duplicates (stable diffs);
 * - every source is well-formed (see checkSource).
 */
export function auditSources(
  base: KnowledgeEntry[],
  grandfathered: string[],
  pathExists: (repoRelative: string) => boolean,
): string[] {
  const problems: string[] = [];
  const byId = new Map(base.map(e => [e.id, e]));
  const listed = new Set(grandfathered);

  const sorted = [...grandfathered].sort();
  if (listed.size !== grandfathered.length) problems.push('grandfather list: contains duplicate ids');
  if (sorted.some((id, i) => id !== grandfathered[i])) problems.push('grandfather list: ids must be sorted');

  for (const id of grandfathered) {
    const e = byId.get(id);
    if (!e) {
      problems.push(`grandfather list: "${id}" is not a knowledge entry. Remove it from the list`);
    } else if (e.sources && e.sources.length > 0) {
      problems.push(`grandfather list: "${id}" now has sources. Remove it from the list`);
    }
  }

  for (const e of base) {
    const sources = e.sources ?? [];
    if (sources.length === 0) {
      if (!listed.has(e.id)) {
        problems.push(`${e.id}: no sources. A new entry must say where its rules were verified (docs/KNOWLEDGE_AUTHORING.md)`);
      }
      continue;
    }
    sources.forEach((src, i) => problems.push(...checkSource(src, `${e.id}.sources[${i}]`, pathExists)));
  }

  return problems;
}
