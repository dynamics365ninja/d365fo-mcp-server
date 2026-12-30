/**
 * The advice after a cut must fit the tool: naming a parameter the tool does not have sends
 * the agent into a call that cannot help it.
 */
import { describe, expect, it } from 'vitest';
import { toolSchemas } from '../../src/server/toolSchemas';
import { adviceForTool, capToolResponse } from '../../src/tools/responseCaps';

const advice = (tool: string): string => {
  const text = capToolResponse(tool, { content: [{ type: 'text', text: 'line\n\n'.repeat(10_000) }] }).content[0].text;
  return text.slice(text.indexOf('✂️'));
};

describe('truncation advice', () => {
  it.each(['validate_code', 'run_bp_check', 'get_workspace_info', 'analyze_code', 'verify_d365fo_project'])(
    '%s is not told to use the paging parameters of get_object_info', tool => {
      expect(advice(tool)).toContain('truncated');
      expect(advice(tool)).not.toMatch(/methodOffset|fieldsOffset|fieldFilter|searchControl|compact/);
    });

  it('names what narrows the tool', () => {
    expect(advice('get_workspace_info')).toContain('diagnostics');
    expect(advice('run_bp_check')).toContain('objects[]');
  });

  // Following advice that names an unknown parameter costs a round trip and changes nothing.
  it.each(toolSchemas.map(t => [t.name, t] as const))('%s: names only parameters it has', (name, tool) => {
    const schema = JSON.stringify(tool.inputSchema);
    for (const [, word] of adviceForTool(name).matchAll(/`(\w+)(?:\[\])?`/g)) {
      expect(schema, `\`${word}\``).toContain(`"${word}"`);
    }
  });
});
