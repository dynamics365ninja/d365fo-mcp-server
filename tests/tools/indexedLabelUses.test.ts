/** find_references for a label: the uses the cross-reference database does not have. */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { writeObjectRows } from '../../src/metadata/objectRows';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import { structuredSize, withNotes, withStructuredContent } from '../../src/utils/structuredOutput';

const open: Array<{ close: () => void }> = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
  vi.unstubAllEnvs();
});

const add = (ix: any, type: string, name: string, model: string, xml: string | undefined, data: object = {}) =>
  writeObjectRows(ix, { type: type as any, name, model, filePath: `${name}.xml`, data: { name, ...data }, xml });
const cls = (name: string, method: string, source: string) =>
  `<AxClass><Name>${name}</Name><Methods><Method><Name>${method}</Name><Source><![CDATA[${source}]]></Source></Method></Methods></AxClass>`;

/** @SYS1 in a relation, an enum, an attribute, literalStr, a message and a report. */
function makeIndex(): any {
  const ix: any = new XppSymbolIndex(':memory:', ':memory:');
  open.push(ix);
  add(
    ix,
    'table',
    'CustTable',
    'Foundation',
    '<AxTable><Name>CustTable</Name><Label>@SYS1</Label><AxTableRelation><Name>CustGroup</Name><EntityRelationshipRole>@SYS1</EntityRelationshipRole></AxTableRelation></AxTable>',
  );
  add(ix, 'class', 'BankContract', 'Foundation', cls('BankContract', 'parm', '[Attr("@SYS1")]\nint parm() {}'));
  add(ix, 'class', 'ContosoFeature', 'ContosoExt', cls('ContosoFeature', 'label', 'return literalStr("@SYS1");'));
  add(ix, 'class', 'BankPrint', 'Foundation', cls('BankPrint', 'run', 'info("@SYS1");'));
  add(
    ix,
    'report',
    'CustReport',
    'Foundation',
    '<AxReport><Name>CustReport</Name><Text>&lt;Value&gt;=Labels!@SYS1&lt;/Value&gt;</Text></AxReport>',
    { reportReferences: [] },
  );
  return ix;
}

const RECORDED = ['Table/CustTable?Label', '/Classes/BankPrint/Methods/run/run_inner'];
const reference = (sourcePath: string) => ({ sourcePath, sourceModule: 'Foundation', line: 0, column: 0 });

async function ask(ix: any, args: Record<string, unknown>, recorded: string[] | null, more: object = {}) {
  const references = (recorded ?? []).map(reference);
  const bridge = recorded && {
    isReady: true,
    metadataAvailable: true,
    xrefAvailable: true,
    findReferences: vi.fn(async () => ({ count: references.length, references, ...more })),
  };
  const result: any = await findReferencesTool(
    { params: { name: 'find_references', arguments: { targetName: '@SYS1', targetType: 'label', ...args } } } as any,
    { symbolIndex: ix, bridge } as any,
  );
  return { result, text: result.content[0].text as string };
}

describe('with the cross-reference database', () => {
  it('lists only what the database does not have, apart from its total', async () => {
    const { result, text } = await ask(makeIndex(), {}, RECORDED);
    expect(text).toContain(
      '**Total:** 2 reference(s) found\n**Not in the database:** 4 more use(s), listed at the end',
    );
    const section = text.slice(text.indexOf('## Not in the cross-reference database (4)'));
    expect(section).toContain('- table **CustTable** › CustGroup › EntityRelationshipRole [Foundation]');
    expect(section).toContain('- class **BankContract** › parm (attribute) [Foundation]');
    expect(section).toContain('- class **ContosoFeature** › label (literalStr()) [ContosoExt]');
    expect(section).toContain('- report **CustReport** › Value (report expression) [Foundation]');
    expect(section).not.toContain('BankPrint');
    expect(withStructuredContent('find_references', result).structuredContent).toMatchObject({
      total: 2,
      unrecordedUses: 4,
    });
    expect(JSON.stringify(withNotes('find_references', result).structuredContent.notes)).toContain('BankContract');
  });

  it('lists a string in code when the database has nothing of that object', async () => {
    const { text } = await ask(makeIndex(), {}, ['Table/CustTable?Label']);
    expect(text).toContain('- class **BankPrint** › run (X++ code)');
  });

  it('does not call a use unrecorded when the database returned only part of its references', async () => {
    const { result, text } = await ask(makeIndex(), {}, RECORDED, { total: 900 });
    expect(text).toContain('**Not in the database:** 3 more use(s)');
    expect(text).not.toContain('EntityRelationshipRole');
    expect(text).toContain('1 use(s) in the symbol index could not be compared');
    expect(result.structuredContent.unrecordedUses).toBe(3);
  });

  it('says what it could not compare when the side asked for has no rows', async () => {
    const { text } = await ask(makeIndex(), { referencedFrom: 'code' }, ['Table/CustTable?Label'], { total: 900 });
    expect(text).toContain('could not be compared');
    expect(text).toContain('- class **ContosoFeature** › label (literalStr())');
  });

  it('keeps to the side that referencedFrom asks for', async () => {
    const code = (await ask(makeIndex(), { referencedFrom: 'code' }, RECORDED)).text;
    expect(code).toContain('Not in the cross-reference database (2)');
    expect(code).toContain('2 more use(s) on the other side are not listed (referencedFrom: code)');
    const metadata = (await ask(makeIndex(), { referencedFrom: 'metadata' }, RECORDED)).text;
    expect(metadata).toContain('EntityRelationshipRole');
    expect(metadata).not.toContain('BankContract');
  });

  it('answers from the index when the database has none, and 0 only when both have none', async () => {
    const used = (await ask(makeIndex(), {}, [])).text;
    expect(used).toContain('**Total References Found:** 6');
    expect(used).not.toContain('No references found');
    const unused = (await ask(makeIndex(), { targetName: '@SYS999' }, [])).text;
    expect(unused).toContain('**Total References Found:** 0');
    expect(unused).toContain('exactly as stored');
  });

  it.each(['/Labels/@SYS1', 'SYS1', '@sys1'])('accepts the target written as %s', async targetName => {
    expect((await ask(makeIndex(), { targetName }, RECORDED)).result.structuredContent.unrecordedUses).toBe(4);
  });

  it('stays within the reply cap with many rows on both sides', async () => {
    const ix = makeIndex();
    for (let i = 0; i < 200; i++) {
      const name = `ContosoPrintContractWithALongName${i}`;
      add(ix, 'class', name, 'ContosoExt', cls(name, 'parmPrint', '[Attr("@SYS1")]\nint parmPrint() {}'));
    }
    const many = Array.from({ length: 400 }, (_, i) => `Form/ContosoRentWorkspace${i}/FormDesign/Main/Open?Text`);
    const { result, text } = await ask(ix, { limit: 1000 }, many);
    expect(text).toContain('do not fit in the reply');
    expect(text).toMatch(/Not in the cross-reference database \(\d+ of 206\)/);
    expect(structuredSize('find_references', result)).toBeLessThanOrEqual(16_000);
  });
});

describe('without the cross-reference database', () => {
  it('lists every use the index has', async () => {
    const { text } = await ask(makeIndex(), {}, null);
    expect(text).toContain('**Total References Found:** 6');
    expect(text).toContain('- class **BankPrint** › run (X++ code)');
  });
});

describe('the answer of the index alone', () => {
  it.each([null, []])('uses the room of the reply and counts by type (database: %s)', async recorded => {
    const ix = makeIndex();
    for (let i = 0; i < 400; i++) {
      const name = `ContosoPrintContractWithALongName${i}`;
      add(ix, 'class', name, 'ContosoExt', cls(name, 'parmPrint', '[Attr("@SYS1")]\nint parmPrint() {}'));
    }
    const { result, text } = await ask(ix, { limit: 1000 }, recorded);
    expect(text).toContain('**Total References Found:** 406');
    expect(text).toContain('**By type:** class 403, table 2, report 1');
    expect(text.match(/^- class/gm)!.length).toBeGreaterThan(100);
    expect(text).toContain('do not fit in the reply');
    expect(structuredSize('find_references', result)).toBeLessThanOrEqual(16_000);
  });
});

describe('what the index does not have', () => {
  it('names the models whose objects it could not read', async () => {
    const ix = makeIndex();
    add(ix, 'table-extension', 'CustTable.ContosoExt', 'ContosoExt', undefined);
    const { text } = await ask(ix, {}, RECORDED);
    expect(text).toContain('1 object(s) of ContosoExt were not searched for labels');
  });

  it('takes the uses of an extension from the extractor', async () => {
    const ix = makeIndex();
    const labelUses = [{ label: '@SYS1', kind: 'property', member: 'ContosoField', property: 'Label', uses: 1 }];
    add(ix, 'table-extension', 'CustTable.ContosoExt', 'ContosoExt', undefined, { labelUses });
    expect((await ask(ix, {}, RECORDED)).text).toContain(
      '- table-extension **CustTable.ContosoExt** › ContosoField › Label [ContosoExt]',
    );
  });

  it('asks for a rebuild when the index is older than the table', async () => {
    const ix = makeIndex();
    ix.db.exec('DELETE FROM _index_meta');
    for (const recorded of [RECORDED, []]) {
      const { text } = await ask(ix, {}, recorded);
      expect(text).toContain('rebuild the whole index');
      expect(text).not.toContain('BankContract');
    }
  });

  it('still asks for it after a build of some models only', async () => {
    const ix = makeIndex();
    ix.db.exec('DELETE FROM _index_meta');
    ix.clearModels(['ContosoExt']);
    add(ix, 'class', 'ContosoFeature', 'ContosoExt', cls('ContosoFeature', 'label', 'return literalStr("@SYS1");'));
    expect((await ask(ix, {}, RECORDED)).text).toContain('rebuild the whole index');
  });

  it.each(['empty', 'none'])('never answers 0 or asks for a rebuild where there is no index: %s', async kind => {
    const ix: any = kind === 'empty' ? new XppSymbolIndex(':memory:', ':memory:') : undefined;
    if (ix) open.push(ix);
    const withDatabase = (await ask(ix, {}, RECORDED)).text;
    expect(withDatabase).toContain('this server has no symbol index');
    expect(withDatabase).not.toContain('rebuild');
    const without = (await ask(ix, {}, null)).text;
    expect(without).toContain('requires the cross-reference database');
    expect(without).not.toContain('Total References Found');
  });

  it('leaves out models outside MODEL_SCOPE and says so', async () => {
    vi.stubEnv('CUSTOM_MODELS', 'ContosoExt,ContosoOther');
    vi.stubEnv('MODEL_SCOPE', 'ContosoOther');
    const { text } = await ask(makeIndex(), {}, []);
    expect(text).toContain('**Total References Found:** 5');
    expect(text).toContain('Model scope: 1 result');
  });

  it('counts as left out only what the database does not have either', async () => {
    vi.stubEnv('CUSTOM_MODELS', 'ContosoExt,ContosoOther');
    vi.stubEnv('MODEL_SCOPE', 'ContosoOther');
    const ix = makeIndex();
    add(ix, 'table', 'ContosoRent', 'ContosoExt', '<AxTable><Name>ContosoRent</Name><Label>@SYS1</Label></AxTable>');
    const { text } = await ask(ix, {}, [...RECORDED, 'Table/ContosoRent?Label']);
    expect(text).toContain('Model scope: 1 result');
  });

  it('says when the index holds custom models only', async () => {
    vi.stubEnv('CUSTOM_MODELS', 'ContosoExt');
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    open.push(ix);
    add(ix, 'class', 'ContosoFeature', 'ContosoExt', cls('ContosoFeature', 'label', 'return literalStr("@SYS1");'));
    expect((await ask(ix, { targetName: '@SYS2' }, null)).text).toContain('custom models only');
    expect((await ask(makeIndex(), {}, null)).text).not.toContain('custom models only');
  });
});
