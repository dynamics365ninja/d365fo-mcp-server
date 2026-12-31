/**
 * labels(action="search") said "Nothing reusable here — create your own label" for "Draft" while
 * SYS has that exact text: the verdict was taken from the rows shown, and SYS ranked 21st. The same
 * sentence came for labels of packages the model does reference. Runs on a real label index.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { visibility } = vi.hoisted(() => ({ visibility: { current: undefined as unknown } }));
vi.mock('../../src/utils/workspaceModelVisibility.js', () => ({ resolverModelVisibility: () => visibility.current }));

import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { NOT_CONCLUSIVE_MARKER, REUSABLE_MARKER, searchLabelsTool } from '../../src/tools/analysis/searchLabels';
import { labelsTool } from '../../src/tools/labels';
import { resetLabelSearchHistory } from '../../src/utils/labelSearchHistory';

let index: XppSymbolIndex;
const add = (pkg: string, model: string, file: string, id: string, text: string) => ({
  labelId: id, labelFileId: file, model, language: 'en-US', text,
  filePath: `C:/Pkgs/${pkg}/${model}/AxLabelFile/LabelResources/en-US/${file}.en-US.label.txt`,
});
const search = async (query: string, extra: Record<string, unknown> = {}) => {
  const r: any = await searchLabelsTool(
    { method: 'tools/call', params: { name: 'search_labels', arguments: { query, ...extra } } }, { symbolIndex: index } as any);
  return r.content[0].text as string;
};
const batch = async (query: string[], extra: Record<string, unknown> = {}) =>
  ((await labelsTool({ method: 'tools/call', params: { name: 'labels', arguments: { action: 'search', query, ...extra } } } as any,
    { symbolIndex: index } as any)) as any).content[0].text as string;
const firstRow = (t: string) => t.split('\n').find(l => l.startsWith('  @'));

beforeEach(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');
  resetLabelSearchHistory();
  vi.stubEnv('D365FO_MODEL_NAME', 'ContosoExt');
  visibility.current = { model: 'ContosoExt', visiblePackages: new Set(['contosoext', 'applicationsuite']) };
});
afterEach(() => { index.close(); vi.unstubAllEnvs(); });

describe('label search: what the model can use comes first', () => {
  it('shows and recommends the SYS label that ranks behind the display cap', async () => {
    index.bulkAddLabels([
      ...Array.from({ length: 30 }, (_, i) => add('TaxEngine', 'TaxEngine', 'TaxEngine', `D${i}`, 'Draft')),
      add('ApplicationPlatform', 'ApplicationPlatform', 'SYS', '@SYS1', 'Draft of the yearly invoice journal'),
      add('ApplicationPlatform', 'ApplicationPlatform', 'SYS', '@SYS101294', 'Draft'),
    ]);
    const t = await search('draft', { maxResults: 4 });
    expect(firstRow(t)).toBe('  @SYS101294 — "Draft" [ApplicationPlatform]');
    expect(t).toContain(`${REUSABLE_MARKER}  literalStr("@SYS101294")`);
    expect(t).not.toContain('Nothing reusable');
  });

  it('finds it behind more matches than are read from the index', async () => {
    index.bulkAddLabels([
      ...Array.from({ length: 260 }, (_, i) => add('TaxEngine', 'TaxEngine', 'TaxEngine', `D${i}`, 'Draft')),
      add('ApplicationPlatform', 'ApplicationPlatform', 'SYS', '@SYS1', 'Draft of the yearly invoice journal'),
    ]);
    expect(firstRow(await search('Draft'))).toContain('@SYS1 ');
  });

  it('lists the usable ones first in an exact search too, and marks the others', async () => {
    index.bulkAddLabels([
      ...Array.from({ length: 30 }, (_, i) => add('TaxEngine', 'TaxEngine', 'TaxEngine', `D${i}`, 'Draft')),
      add('ApplicationSuite', 'Foundation', 'ProjPlan', 'Draft', 'Draft'),
      add('ApplicationPlatform', 'ApplicationPlatform', 'SYS', '@SYS101294', 'Draft'),
    ]);
    const t = await batch(['Draft'], { exact: true, maxMatches: 3 });
    const rows = t.split('\n').filter(l => l.startsWith('  @'));
    expect(rows.map(r => r.trim().split(' ')[0])).toEqual(['@SYS101294', '@ProjPlan:Draft', '@TaxEngine:D0']);
    expect(rows.map(r => r.includes('⚠️'))).toEqual([false, false, true]);
    expect(t).toContain('ContosoExt does not reference');
  });

  it('reads exact texts before better ranked partial ones', () => {
    index.bulkAddLabels([
      ...Array.from({ length: 10 }, (_, i) => add('P', 'M', 'F', `A${i}`, 'Draft draft')),
      { ...add('P', 'M', 'F', 'Exact', ' draft '), comment: 'a long comment that lowers the rank of this row '.repeat(5) },
    ]);
    expect(index.searchLabels('Draft', { limit: 1 })[0].labelId).toBe('Exact');
  });

  it('recommends a label of a package the model references', async () => {
    index.bulkAddLabels([add('ApplicationSuite', 'Foundation', 'ProjPlan', 'Draft', 'Draft')]);
    const t = await search('Draft');
    expect(t).toContain('literalStr("@ProjPlan:Draft")');
    expect(t).not.toContain('⚠️');
  });

  it('says nothing is reusable only when the references are known', async () => {
    index.bulkAddLabels([add('TaxEngine', 'TaxEngine', 'TaxEngine', 'Draft', 'Draft')]);
    const known = await search('Draft');
    expect(known).toContain('Nothing reusable here');
    expect(known).toContain('in packages ContosoExt does not reference');
    visibility.current = undefined;
    const unknown = await search('Draft');
    expect(unknown).not.toContain('Nothing reusable here');
    expect(unknown).toContain(`${NOT_CONCLUSIVE_MARKER} the package references of your model are not known`);
    expect(unknown).not.toContain(REUSABLE_MARKER);
  });

  it('a model filter does not make that model the caller\'s own', async () => {
    index.bulkAddLabels([add('TaxEngine', 'TaxEngine', 'TaxEngine', 'Draft', 'Draft')]);
    const t = await search('Draft', { model: 'TaxEngine' });
    expect(t).not.toContain(REUSABLE_MARKER);
    expect(t).toContain(`${NOT_CONCLUSIVE_MARKER} only model "TaxEngine" was searched`);
  });

  it('a filtered miss does not say that nothing exists, alone or in a batch', async () => {
    index.bulkAddLabels([add('ApplicationPlatform', 'ApplicationPlatform', 'SYS', '@SYS101294', 'Draft')]);
    expect(await search('Draft', { labelFileId: 'ContosoExt' })).not.toContain('Nothing reusable here');
    const t = await batch(['Draft', 'Closed'], { labelFileId: 'ContosoExt' });
    expect(t).not.toContain('Nothing reusable here');
    expect(t).not.toContain('Stop searching');
    expect(t).toContain('That does not mean none exists');
  });

  it('a batch keeps the doubt about unknown references, and the verdict when there is none', async () => {
    index.bulkAddLabels([add('TaxEngine', 'TaxEngine', 'TaxEngine', 'Draft', 'Draft')]);
    expect(await batch(['Draft'])).toContain('Stop searching and create your own');
    visibility.current = undefined;
    expect(await batch(['Draft'])).not.toContain('Nothing reusable here');
  });

  it('more matches than were judged, none usable: says how many', async () => {
    index.bulkAddLabels(Array.from({ length: 260 }, (_, i) => add('TaxEngine', 'TaxEngine', 'TaxEngine', `D${i}`, 'Draft')));
    const t = await search('Draft');
    expect(t).toContain('only the 200 best matches were judged');
    expect(t).not.toContain('Nothing reusable here');
  });

  it('finds an exact text that differs in the case of a non-ASCII letter', () => {
    const cs = (id: string, text: string) => ({ ...add('P', 'M', 'F', id, text), language: 'cs' });
    index.bulkAddLabels([...Array.from({ length: 5 }, (_, i) => cs(`A${i}`, 'účet účet')), cs('Exact', 'Účet')]);
    expect(index.searchLabels('účet', { language: 'cs', limit: 1 })[0].labelId).toBe('Exact');
  });
});
