/**
 * Static event handlers: every attribute kind, not just [SubscribesTo].
 *
 * Without a cross-reference database extension_info(mode="events") only matched
 * `SubscribesTo(` in the 10-line source snippet, capped at 50, and extension_info
 * (mode="coc", includeEventHandlers) at 20. On an installation with several custom
 * repositories 8 of 47 handler classes came back and the answer read as "no handlers".
 * The handlers written with DataEventHandler, the Form*EventHandler family and
 * Pre/PostHandlerFor were never found.
 *
 * The attributes are now parsed once at index time into event_handlers.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { parseEventHandlerAttributes, EVENT_HANDLER_ATTRIBUTES } from '../../src/metadata/eventHandlerAttributes.js';
import { extensionMembersFrom } from '../../src/metadata/xmlParser.js';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { findEventHandlersTool } from '../../src/tools/knowledge/findEventHandlers';
import { findCocExtensionsTool } from '../../src/tools/knowledge/findCocExtensions';

describe('parseEventHandlerAttributes', () => {
  it('reads all eight attribute kinds', () => {
    const cases: Array<[string, Record<string, string | undefined>]> = [
      ['[SubscribesTo(tableStr(CustTable), delegateStr(CustTable, onInserted))]',
        { kind: 'SubscribesTo', targetKind: 'table', target: 'CustTable', event: 'onInserted' }],
      ['[DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]',
        { kind: 'DataEventHandler', targetKind: 'table', target: 'CustTable', event: 'Inserted' }],
      ['[FormEventHandler(formStr(SalesTable), FormEventType::Initialized)]',
        { kind: 'FormEventHandler', targetKind: 'form', target: 'SalesTable', event: 'Initialized' }],
      ['[FormDataSourceEventHandler(formDataSourceStr(SalesTable, SalesLine), FormDataSourceEventType::Written)]',
        { kind: 'FormDataSourceEventHandler', target: 'SalesTable', member: 'SalesLine', event: 'Written' }],
      ['[FormDataFieldEventHandler(formDataFieldStr(SalesTable, SalesLine, ItemId), FormDataFieldEventType::Modified)]',
        { kind: 'FormDataFieldEventHandler', target: 'SalesTable', member: 'SalesLine.ItemId', event: 'Modified' }],
      ['[FormControlEventHandler(formControlStr(SalesTable, LineStripNew), FormControlEventType::Clicked)]',
        { kind: 'FormControlEventHandler', target: 'SalesTable', member: 'LineStripNew', event: 'Clicked' }],
      ['[PreHandlerFor(classStr(SalesFormLetter), methodStr(SalesFormLetter, run))]',
        { kind: 'PreHandlerFor', targetKind: 'class', target: 'SalesFormLetter', event: 'run' }],
      ['[PostHandlerFor(tableStr(SalesLine), tableMethodStr(SalesLine, insert))]',
        { kind: 'PostHandlerFor', targetKind: 'table', target: 'SalesLine', event: 'insert' }],
    ];
    expect(cases.map(c => c[1].kind)).toEqual([...EVENT_HANDLER_ATTRIBUTES]);
    for (const [attr, want] of cases) {
      const [got] = parseEventHandlerAttributes(`${attr}\npublic static void h(Common _sender) { }`);
      expect(got).toMatchObject(want);
    }
  });

  it('ignores case, spaces and line breaks inside the attribute', () => {
    const src = `[ dataeventhandler (\n    tableStr( CustTable ),\n    DataEventType :: Updated\n) ]\npublic static void h() { }`;
    expect(parseEventHandlerAttributes(src)).toEqual([
      expect.objectContaining({ kind: 'DataEventHandler', target: 'CustTable', event: 'Updated' }),
    ]);
  });

  it('reads stacked attributes and several in one bracket', () => {
    const src = `[PostHandlerFor(tableStr(SalesLine), tableMethodStr(SalesLine, insert)),
                  PostHandlerFor(tableStr(SalesLine), tableMethodStr(SalesLine, update))]
                 [DataEventHandler(tableStr(SalesTable), DataEventType::Deleted)]
                 public static void h(XppPrePostArgs _args) { }`;
    expect(parseEventHandlerAttributes(src).map(a => `${a.kind}:${a.target}.${a.event}`)).toEqual([
      'PostHandlerFor:SalesLine.insert', 'PostHandlerFor:SalesLine.update', 'DataEventHandler:SalesTable.Deleted',
    ]);
  });

  it('does not read the method body or a commented-out attribute', () => {
    const src = `// [DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]
      public void notAHandler()
      {
          str s = '[DataEventHandler(tableStr(VendTable), DataEventType::Inserted)]';
      }`;
    expect(parseEventHandlerAttributes(src)).toEqual([]);
  });

  it('extension members record every kind in event_subscriptions', () => {
    const { eventSubscriptions } = extensionMembersFrom([
      { name: 'a', source: '[FormEventHandler(formStr(SalesTable), FormEventType::Initialized)]\npublic static void a() {}' },
      { name: 'b', source: '[SubscribesTo(tableStr(CustTable), delegateStr(CustTable, onInserted))]\npublic static void b() {}' },
    ]);
    expect(eventSubscriptions).toEqual([
      '[FormEventHandler(formStr(SalesTable), FormEventType::Initialized)',
      '[SubscribesTo(tableStr(CustTable), delegateStr(CustTable, onInserted))',
    ]);
  });
});

const open: any[] = [];
afterEach(() => { for (const i of open.splice(0)) i.close?.(); });

function indexWith(methods: Array<{ cls: string; name: string; model: string; source: string }>) {
  const index: any = new XppSymbolIndex(':memory:', ':memory:');
  open.push(index);
  for (const m of methods) {
    index.addSymbol({
      name: m.name, type: 'method', parentName: m.cls, model: m.model,
      filePath: `K:\\${m.model}\\AxClass\\${m.cls}.xml`,
      source: m.source, sourceSnippet: m.source.split('\n').slice(0, 10).join('\n'),
    });
  }
  return index;
}

const req = (args: Record<string, unknown>) => ({ params: { name: 'x', arguments: args } }) as any;
const ctx = (index: any) => ({ symbolIndex: index }) as any;

const HANDLERS = [
  { cls: 'ContosoCustTableHandler', name: 'onInserted', model: 'ContosoExt',
    source: '[DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]\npublic static void onInserted(Common _sender, DataEventArgs _e) { }' },
  { cls: 'ContosoCustTableHandler', name: 'postValidate', model: 'ContosoExt',
    source: '[PostHandlerFor(tableStr(CustTable), tableMethodStr(CustTable, validateWrite))]\npublic static void postValidate(XppPrePostArgs _args) { }' },
  { cls: 'ContosoCustFormHandler', name: 'custTableWritten', model: 'ContosoExt',
    source: '[FormDataSourceEventHandler(formDataSourceStr(CustTable, CustTable), FormDataSourceEventType::Written)]\npublic static void custTableWritten(FormDataSource _ds, FormDataSourceEventArgs _e) { }' },
  { cls: 'CustTableEventHandler', name: 'custTable_onInserting', model: 'ApplicationSuite',
    source: '[SubscribesTo(tableStr(CustTable), delegateStr(CustTable, onInserting))]\npublic static void custTable_onInserting(Common _sender) { }' },
  { cls: 'VendTableHandler', name: 'onInserted', model: 'ApplicationSuite',
    source: '[DataEventHandler(tableStr(VendTable), DataEventType::Inserted)]\npublic static void onInserted(Common _sender, DataEventArgs _e) { }' },
];

describe('extension_info events read the event_handlers table', () => {
  it('lists every attribute kind for the target, with its kind', async () => {
    const res = await findEventHandlersTool(req({ targetTable: 'CustTable' }), ctx(indexWith(HANDLERS)));
    const text = res.content[0].text;
    expect(text).toContain('ContosoCustTableHandler.onInserted [ContosoExt] (DataEventHandler)');
    expect(text).toContain('ContosoCustTableHandler.postValidate [ContosoExt] (PostHandlerFor)');
    expect(text).toContain('CustTableEventHandler.custTable_onInserting [ApplicationSuite] (SubscribesTo)');
    expect(text).not.toContain('VendTableHandler');
  });

  it('finds form handlers when the target is a form', async () => {
    const res = await findEventHandlersTool(req({ targetClass: 'CustTable' }), ctx(indexWith(HANDLERS)));
    expect(res.content[0].text).toContain('ContosoCustFormHandler.custTableWritten [ContosoExt] (FormDataSourceEventHandler on CustTable)');
  });

  it('matches onInserted to DataEventType::Inserted', async () => {
    const res = await findEventHandlersTool(req({ targetTable: 'CustTable', eventName: 'onInserted' }), ctx(indexWith(HANDLERS)));
    const text = res.content[0].text;
    expect(text).toContain('ContosoCustTableHandler.onInserted');
    expect(text).not.toContain('postValidate');
  });

  it('reports the total when the list is cut', async () => {
    const many = Array.from({ length: 130 }, (_, i) => ({
      cls: `ContosoHandler${String(i).padStart(3, '0')}`, name: 'onInserted', model: 'ContosoExt',
      source: '[DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]\npublic static void onInserted() { }',
    }));
    const res = await findEventHandlersTool(req({ targetTable: 'CustTable', handlerType: 'static' }), ctx(indexWith(many)));
    expect(res.content[0].text).toContain('Showing 100 of 130 static handlers');
  });

  it('keeps the rows in step when a method is re-indexed or its file removed', async () => {
    const index = indexWith(HANDLERS.slice(0, 1));
    index.addSymbol({
      name: 'onInserted', type: 'method', parentName: 'ContosoCustTableHandler', model: 'ContosoExt',
      filePath: 'K:\\ContosoExt\\AxClass\\ContosoCustTableHandler.xml',
      source: '[DataEventHandler(tableStr(CustTable), DataEventType::Updated)]\npublic static void onInserted() { }',
    });
    const rows = index.db.prepare('SELECT event FROM event_handlers').all();
    expect(rows).toEqual([{ event: 'Updated' }]);
    index.removeSymbolsByFile('K:\\ContosoExt\\AxClass\\ContosoCustTableHandler.xml');
    expect(index.db.prepare('SELECT COUNT(*) AS n FROM event_handlers').get().n).toBe(0);
  });

  it('drops the row when the method loses its attribute', () => {
    const index = indexWith(HANDLERS.slice(0, 1));
    index.addSymbol({
      name: 'onInserted', type: 'method', parentName: 'ContosoCustTableHandler', model: 'ContosoExt',
      filePath: 'K:\\ContosoExt\\AxClass\\ContosoCustTableHandler.xml',
      source: 'public static void onInserted() { }',
    });
    expect(index.db.prepare('SELECT COUNT(*) AS n FROM event_handlers').get().n).toBe(0);
  });

  it('reads an attribute below a doc comment that contains a brace', () => {
    const attrs = parseEventHandlerAttributes(
      '/// Handles {CustTable}.\n[DataEventHandler(tableStr(CustTable), DataEventType::Inserted)]\npublic static void onInserted() { }');
    expect(attrs.map(a => a.target)).toEqual(['CustTable']);
  });

  it('says a reindex is needed on an index without the table rows', async () => {
    const index: any = new XppSymbolIndex(':memory:', ':memory:');
    open.push(index);
    const res = await findEventHandlersTool(req({ targetTable: 'CustTable' }), ctx(index));
    expect(res.content[0].text).toContain('Rebuild the index');
  });
});

describe('extension_info coc includeEventHandlers reads the same table', () => {
  it('lists the non-SubscribesTo handlers', async () => {
    const res = await findCocExtensionsTool(req({ className: 'CustTable', includeEventHandlers: true }), ctx(indexWith(HANDLERS)));
    const text = res.content[0].text;
    expect(text).toContain('Event Handlers subscribing to CustTable events (4)');
    expect(text).toContain('ContosoCustTableHandler.postValidate [ContosoExt] — event: CustTable.validateWrite (PostHandlerFor)');
  });
});
