/** H-030, H-026, H-018: what the label tools and a create say about what they were not told. */
import { describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ model: undefined as unknown }));
vi.mock('../../src/utils/configManager', async orig => {
  const actual = await orig<typeof import('../../src/utils/configManager')>();
  return { ...actual, getConfigManager: () => ({ ensureLoaded: async () => {}, getModelName: () => 'ContosoExt', getPackagePath: () => 'C:/contoso-none' }) };
});
vi.mock('../../src/tools/write/deleteLabel', async orig => {
  const actual = await orig<typeof import('../../src/tools/write/deleteLabel')>();
  return { ...actual, deleteLabelTool: async (r: any) => { seen.model = r.params.arguments.model; return { content: [{ type: 'text', text: 'x' }] }; } };
});

import { labelsTool } from '../../src/tools/labels';
import { argumentProblem } from '../../src/tools/write/zodRefusal';
import { LABEL_OP_PARAMS } from '../../src/tools/write/modifyD365File';
import { z } from 'zod';

const labels = (args: Record<string, unknown>) =>
  labelsTool({ method: 'tools/call', params: { name: 'labels', arguments: args } } as any, { symbolIndex: {} } as any);

describe('labels without a model', () => {
  it('writes to the configured one; a given one stands', async () => {
    await labels({ action: 'delete', labelId: 'A', labelFileId: 'ContosoExt' });
    expect(seen.model).toBe('ContosoExt');
    await labels({ action: 'delete', labelId: 'A', labelFileId: 'ContosoExt', model: 'ContosoCore' });
    expect(seen.model).toBe('ContosoCore');
  });

  it('a validation error is told in words', () => {
    const { error } = z.object({ model: z.string() }).safeParse({});
    expect(argumentProblem(error)).toMatch(/^model: /);
    expect(argumentProblem(new Error('locked'))).toBe('locked');
  });

  it('raw help text of a field becomes a label, as its label does', () => {
    expect(LABEL_OP_PARAMS.map(p => p.key)).toContain('fieldHelpText');
  });
});
