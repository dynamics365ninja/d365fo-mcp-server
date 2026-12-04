/**
 * Warehouse-app grounding: an agent asked to build a mobile-app screen grounds
 * itself with get_knowledge and object_patterns first. The answers must carry the
 * names it then has to write, or it guesses them.
 */

import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { objectPatternsTool } from '../../src/tools/knowledge/objectPatterns';
import { xppKnowledgeTool } from '../../src/tools/knowledge/xppKnowledge';

const ctx: any = { symbolIndex: {}, parser: {} };
const text = (r: any): string => r.content?.[0]?.text ?? '';

const call = (name: string, args: Record<string, unknown>): CallToolRequest => ({
  method: 'tools/call',
  params: { name, arguments: args },
});

/** Task shape → the identifiers its grounding must actually hand the agent. */
const GROUNDED: Array<{ task: string; topics: string[]; pattern: string; mustName: string[] }> = [
  {
    task: 'build a ProcessGuide flow',
    topics: ['process-guide-framework'],
    pattern: 'processguide-flow',
    mustName: [
      'ProcessGuideController',
      'ProcessGuideStep',
      'ProcessGuidePageBuilder',
      'ProcessGuideStepWithoutPrompt',
      'initializeNavigationRoute',
      'addProcessCompletionMessage',
      '#ProcessGuideActionNames',
    ],
  },
  {
    task: 'add a control to a standard ProcessGuide page',
    topics: ['coc-authoring'],
    pattern: 'processguide-page-control',
    mustName: ['addDataControls', 'ExtensionOf', 'ProcessGuidePage'],
  },
  {
    task: 'extend a legacy WHSWorkExecuteDisplay screen',
    topics: ['warehouse-mobile-app'],
    pattern: 'legacy-workexecutedisplay',
    mustName: ['WHSWorkExecuteDisplay', 'processWorkLine', 'find_references'],
  },
  {
    task: 'resolve a GS1 scan',
    topics: ['barcode-scanning', 'warehouse-mobile-app'],
    pattern: 'gs1-scan-input',
    mustName: ['application identifier', 'group separator'],
  },
];

describe('warehouse-app grounding', () => {
  it.each(GROUNDED)('$task: knowledge and pattern answers name what must be written', async g => {
    const answers: string[] = [];

    for (const topic of g.topics) {
      const out = text(await xppKnowledgeTool(call('get_knowledge', { topic })));
      expect(out, `get_knowledge(topic="${topic}")`).not.toContain('❌ No matching');
      answers.push(out);
    }

    const result: any = await objectPatternsTool(
      call('object_patterns', { domain: 'mobile-app', pattern: g.pattern }),
      ctx,
    );
    expect(result.isError, `object_patterns(pattern="${g.pattern}")`).toBeFalsy();
    answers.push(text(result));

    const combined = answers.join('\n');
    expect(g.mustName.filter(name => !combined.includes(name))).toEqual([]);
  });
});
