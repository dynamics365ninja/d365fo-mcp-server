/**
 * MODEL_SCOPE limits analysis answers to the custom models one project uses.
 *
 * One server can read several custom repositories. Without a scope, extensions and
 * references from another project's models crowd the answer. With MODEL_SCOPE set,
 * custom models outside it are left out and the answer counts them. Standard models
 * are never filtered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyModelScope, isOutOfScope, modelScopeNote } from '../../src/utils/modelScope.js';
import { tryBridgeCocExtensions, tryBridgeEventHandlers } from '../../src/bridge/bridgeAdapter.js';
import type { XrefSource } from '../../src/xref/xrefSource.js';

beforeEach(() => {
  vi.stubEnv('CUSTOM_MODELS', 'ContosoExt,ContosoCore,ContosoOther');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('model scope', () => {
  it('filters nothing when MODEL_SCOPE is not set', () => {
    vi.stubEnv('MODEL_SCOPE', '');
    const r = applyModelScope([{ m: 'ContosoOther' }, { m: 'ApplicationSuite' }], x => x.m);
    expect(r.kept).toHaveLength(2);
    expect(modelScopeNote(r)).toBe('');
  });

  it('leaves out custom models outside the scope, keeps standard and scoped ones', () => {
    vi.stubEnv('MODEL_SCOPE', 'ContosoExt, contosocore');
    expect(isOutOfScope('ContosoOther')).toBe(true);
    expect(isOutOfScope('ContosoExt')).toBe(false);
    expect(isOutOfScope('ContosoCore')).toBe(false);
    expect(isOutOfScope('ApplicationSuite')).toBe(false);
    const r = applyModelScope(
      [{ m: 'ContosoExt' }, { m: 'ContosoOther' }, { m: 'ApplicationSuite' }, { m: 'ContosoOther' }],
      x => x.m,
    );
    expect(r.kept.map(x => x.m)).toEqual(['ContosoExt', 'ApplicationSuite']);
    expect(r.hidden).toBe(2);
    expect(modelScopeNote(r)).toContain('2 result(s) from custom models outside MODEL_SCOPE (ContosoOther)');
  });

  it('applies to the cross-reference event handler list too', async () => {
    vi.stubEnv('MODEL_SCOPE', 'ContosoExt');
    const source = {
      isReady: true,
      xrefAvailable: true,
      findEventSubscribers: async () => ({
        targetName: 'SalesLine',
        count: 1,
        _source: 'xref',
        handlers: [{ className: 'ContosoOtherHandler', methodName: 'onInserted', module: 'ContosoOther', handlerType: 'static' }],
      }),
    } as unknown as XrefSource;
    const text = (await tryBridgeEventHandlers(source, 'SalesLine'))!.content[0].text as string;
    expect(text).not.toContain('ContosoOtherHandler');
    expect(text).toContain('1 result(s) from custom models outside MODEL_SCOPE (ContosoOther)');
  });

  it('applies to the cross-reference CoC list and says what it left out', async () => {
    vi.stubEnv('MODEL_SCOPE', 'ContosoExt');
    const source = {
      isReady: true,
      xrefAvailable: true,
      findExtensionClasses: async () => ({
        baseClassName: 'SalesLineType',
        count: 2,
        _source: 'xref',
        extensions: [
          { className: 'ContosoSalesLineType_Extension', module: 'ContosoExt', wrappedMethods: ['insert'] },
          { className: 'ContosoOtherSalesLineType_Extension', module: 'ContosoOther', wrappedMethods: ['insert'] },
        ],
      }),
    } as unknown as XrefSource;
    const r = await tryBridgeCocExtensions(source, 'SalesLineType');
    const text = r!.content[0].text as string;
    expect(text).toContain('ContosoSalesLineType_Extension');
    expect(text).not.toContain('ContosoOtherSalesLineType_Extension');
    expect(text).toContain('1 result(s) from custom models outside MODEL_SCOPE (ContosoOther)');
  });
});
