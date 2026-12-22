/**
 * The line that turns the dominant waste pattern into one call.
 *
 * 45 of 273 sampled tool calls were consecutive single-op modifies, and 40 of 49
 * modifies were single-op even though operations[] already existed — so the hint
 * has to name the concrete call, with the name the object ACTUALLY carries.
 */

import { describe, it, expect } from 'vitest';
import { renderEquivalentModifyCall } from '../../src/tools/write/createD365File';
import { renderBatchEditHint } from '../../src/tools/write/inlineWriteVerification';

describe('renderBatchEditHint', () => {
  it('names the batched modify call after a create', () => {
    const out = renderBatchEditHint('table', 'CtsoMyTable', { afterCreate: true });
    expect(out).toContain('d365fo_file(action="modify"');
    expect(out).toContain('objectType="table"');
    expect(out).toContain('objectName="CtsoMyTable"');
    expect(out).toContain('operations:[');
  });

  it('uses the name the object actually got, never the one that was requested', () => {
    // A create that applied the model prefix must not hand back a follow-up call
    // aimed at an object that does not exist.
    const out = renderBatchEditHint('table', 'CtsoMyTable', { afterCreate: true });
    expect(out).toContain('CtsoMyTable');
    expect(out).not.toContain('"MyTable"');
  });

  it('points a single modify at operations[] for the rest of the edits', () => {
    const out = renderBatchEditHint('table', 'CustTable');
    expect(out).toContain('CustTable');
    expect(out).toContain('operations:[');
    expect(out).toContain('ONE modify call');
    // Not the create wording — this one is a follow-up, not a first step.
    expect(out).not.toContain('d365fo_file(action="modify"');
  });

  it('says nothing when there is no object to name', () => {
    expect(renderBatchEditHint('table', '')).toBe('');
    expect(renderBatchEditHint('table', '', { afterCreate: true })).toBe('');
  });

  it('names only a type modify takes: a business event is a class, a service group has no modify', () => {
    const hint = (type: string) => renderBatchEditHint(type, 'ContosoThing', { afterCreate: true });
    expect(hint('business-event')).toContain('objectType="class"');
    for (const type of ['service-group', 'tile', 'kpi', 'macro', 'configuration-key', 'security-policy', 'workflow-type']) {
      expect(hint(type), type).toBe('');
    }
  });

  it('holds for the call offered when the object is already there', () => {
    const sourceCode = 'public class ContosoThing\n{\n    void run()\n    {\n    }\n}';
    expect(renderEquivalentModifyCall('business-event', 'ContosoThing', { sourceCode })).toContain('objectType="class"');
    expect(renderEquivalentModifyCall('tile', 'ContosoThing', { properties: { label: '@SYS1' } })).not.toContain('action="modify"');
  });
});
