/**
 * Event handlers with a cross-reference database: candidates, confirmed by attribute.
 *
 * FindEventSubscribers accepts any class member that references the target from a class
 * whose path contains Handler, Events or Extension. For SalesLine that listed 960
 * "handlers", most of them ordinary references from extension classes. Its LIKE terms
 * also carried an unescaped "_" ('%_Handler%'), and forms were not targets at all.
 *
 * With the attribute index (event_handlers) the xref rows are candidates only: a
 * candidate in an indexed class counts when it carries an event handler attribute for
 * the target, and is dropped otherwise. A candidate whose class is not indexed is
 * listed apart, as unconfirmed.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { findEventHandlersTool } from '../../src/tools/knowledge/findEventHandlers';
import { EVENT_SOURCE_FILTER, eventSubscriberTargets } from '../../src/xref/xrefPaths';
import { XREF_SERVICE_CS, readStripped, methodBody } from '../bridge/csharpSource';

const open: any[] = [];
afterEach(() => { for (const i of open.splice(0)) i.close?.(); });

function index() {
  const ix: any = new XppSymbolIndex(':memory:', ':memory:');
  open.push(ix);
  const add = (cls: string, method: string, source: string) => {
    ix.addSymbol({ name: cls, type: 'class', model: 'ContosoExt', filePath: `K:\\${cls}.xml` });
    ix.addSymbol({ name: method, type: 'method', parentName: cls, model: 'ContosoExt', filePath: `K:\\${cls}.xml`, source });
  };
  add('ContosoSalesLineHandler', 'postInsert',
    '[PostHandlerFor(tableStr(SalesLine), tableMethodStr(SalesLine, insert))]\npublic static void postInsert(XppPrePostArgs _a) { }');
  // An extension class that only uses SalesLine: a plain reference, not a handler.
  add('ContosoSalesLine_Extension', 'contosoQty',
    'public Qty contosoQty()\n{\n    return this.SalesQty;\n}');
  return ix;
}

function contextWith(ix: any, handlers: any[]) {
  const findEventSubscribers = vi.fn(async () => ({
    targetName: 'SalesLine', count: handlers.length, handlers, _source: 'test',
  }));
  return {
    ctx: { symbolIndex: ix, bridge: { isReady: true, xrefAvailable: true, findEventSubscribers } } as any,
    findEventSubscribers,
  };
}

const req = (args: Record<string, unknown>) => ({ params: { name: 'x', arguments: args } }) as any;

describe('xref event subscribers are confirmed by attribute', () => {
  it('drops plain references, keeps attributed handlers, lists unindexed classes apart', async () => {
    const { ctx } = contextWith(index(), [
      { className: 'ContosoSalesLineHandler', methodName: 'postInsert', handlerType: 'post' },
      { className: 'ContosoSalesLine_Extension', methodName: 'contosoQty', handlerType: 'static' },
      { className: 'FabrikamSalesLineEventHandler', methodName: 'onInserted', module: 'Fabrikam', handlerType: 'dataEvent' },
    ]);
    const text = (await findEventHandlersTool(req({ targetTable: 'SalesLine' }), ctx)).content[0].text;
    expect(text).toContain('ContosoSalesLineHandler.postInsert [ContosoExt] (PostHandlerFor)');
    expect(text).toContain('3 candidate(s), 1 confirmed by attribute, 1 plain reference(s) dropped');
    expect(text).toMatch(/Unconfirmed:[\s\S]*FabrikamSalesLineEventHandler\.onInserted \[Fabrikam\]/);
    expect(text).not.toContain('contosoQty');
  });

  it('still returns the xref answer as before on an index without the attribute rows', async () => {
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    open.push(ix);
    const { ctx } = contextWith(ix, [{ className: 'ContosoSalesLine_Extension', methodName: 'contosoQty', handlerType: 'static' }]);
    const text = (await findEventHandlersTool(req({ targetTable: 'SalesLine' }), ctx)).content[0].text;
    expect(text).toContain('Found 1 handler(s)');
  });
});

describe('the candidate query', () => {
  it('targets forms as well as tables and classes (SQLite provider)', () => {
    const t = eventSubscriberTargets('SalesTable');
    expect(t.exact).toContain('/Forms/SalesTable');
    expect(t.patterns).toContainEqual({ prefix: '/Forms/SalesTable/' });
  });

  it('has no unescaped "_" wildcard in its name filter (SQLite provider and bridge)', () => {
    expect(EVENT_SOURCE_FILTER).not.toMatch(/'%_/);
    const body = methodBody(readStripped(XREF_SERVICE_CS), 'public object FindEventSubscribers(');
    expect(body).not.toMatch(/LIKE '%_/);
    expect(body).toContain('@TargetForm');
    expect(body).toContain('$"/Forms/{escTarget}/%"');
  });
});
