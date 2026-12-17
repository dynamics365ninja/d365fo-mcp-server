/**
 * H-068: the generated service checked its data on create only, and called itself an OData service.
 *
 * The select sits inside the transaction because that is the documented shape. One before ttsbegin
 * does work (SysTest, 2026-12-16), so it was not a failure.
 */
import { describe, it, expect } from 'vitest';
import { codeGenTool } from '../../src/tools/smart/codeGen';

describe('generate_object pattern service-class-ais', async () => {
  const r: any = await codeGenTool({ method: 'tools/call', params: { name: 'g', arguments: { pattern: 'service-class-ais', name: 'ContosoRent' } } } as any);
  const text: string = r.content[0].text;

  it.each([['update', 'validateWrite()'], ['delete', 'validateDelete()']])('%s calls %s, on a buffer selected in the transaction', (method, check) => {
    const body = text.slice(text.indexOf(`public void ${method}(`)).split('\n    }\n')[0];
    const order = ['ttsbegin;', 'forupdate record', check, `record.${method}();`, 'ttscommit;'].map(s => body.indexOf(s));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('says where a custom service is called', () => {
    expect(text).toContain('/api/services/{group}/{service}/{operation}');
    expect(text).not.toMatch(/OData v4|AIF/);
  });
});
