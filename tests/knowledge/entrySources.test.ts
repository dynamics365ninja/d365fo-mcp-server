/**
 * Provenance (`sources`) on the live KNOWLEDGE_BASE.
 *
 * Two promises are pinned: the gate passes on the committed knowledge and
 * grandfather list (the same check `npm run eval:knowledge-audit` runs in the
 * eval-gate workflow), and `sources` never reaches the model — no formatter of
 * get_knowledge output (concise, detailed, the topic list) renders it.
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { KNOWLEDGE_BASE, xppKnowledgeTool, type KnowledgeSource } from '../../src/tools/knowledge/xppKnowledge';
import { auditSources } from '../../src/eval/audit/knowledgeSources';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const GRANDFATHERED: string[] = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, 'eval', 'knowledge-sources.grandfathered.json'), 'utf8'),
);

const sourced = KNOWLEDGE_BASE.filter(e => (e.sources ?? []).length > 0);

async function render(args: Record<string, unknown>): Promise<string> {
  const req: CallToolRequest = { method: 'tools/call', params: { name: 'get_xpp_knowledge', arguments: args } };
  const result = await xppKnowledgeTool(req);
  return (result.content?.[0] as { text?: string })?.text ?? '';
}

/** Text that only a rendered source could put into the output. */
function sourceFingerprints(s: KnowledgeSource): string[] {
  switch (s.kind) {
    case 'learn': return [s.url, ...(s.msDate ? [s.msDate] : [])];
    case 'code': return [s.path];
    case 'xppc': return [s.date, ...(s.note ? [s.note] : [])];
    case 'runtime': return [s.date, ...(s.note ? [s.note] : [])];
  }
}

describe('KNOWLEDGE_BASE provenance', () => {
  it('passes the sources gate with the committed grandfather list', () => {
    const problems = auditSources(KNOWLEDGE_BASE, GRANDFATHERED, p => fs.existsSync(path.join(REPO_ROOT, p)));
    expect(problems, `\n${problems.join('\n')}`).toEqual([]);
  });

  it('has sourced entries, so the rendering checks below are not vacuous', () => {
    expect(sourced.length).toBeGreaterThan(0);
  });

  for (const format of ['concise', 'detailed'] as const) {
    it(`never renders sources in ${format} output`, async () => {
      for (const e of sourced) {
        const text = await render({ topic: e.id, format });
        expect(text, `${e.id} was not returned for its own id`).toContain(e.title);
        for (const fp of e.sources!.flatMap(sourceFingerprints)) {
          expect(text, `${e.id} (${format}) leaks source text "${fp}"`).not.toContain(fp);
        }
        expect(text).not.toMatch(/learn\.microsoft\.com|\bmsDate\b|\bkind:\s*'|"kind"/);
      }
    });
  }

  it('never renders sources in the topic list', async () => {
    const text = await render({ topic: '' });
    for (const fp of sourced.flatMap(e => e.sources!.flatMap(sourceFingerprints))) {
      expect(text).not.toContain(fp);
    }
    expect(text).not.toMatch(/learn\.microsoft\.com|\bmsDate\b|"kind"/);
  });
});
