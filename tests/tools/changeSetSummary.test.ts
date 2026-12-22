import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  aotPathParts, describeElementDiff, diffObjectXml, namedElements, parseNameStatus, readChangeSet,
  renderChangeSetSummary,
} from '../../src/tools/sdlc/changeSetSummary';

const table = (opts: { label?: string; fields: string[]; method?: string; index?: string }) => `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentTable</Name>
\t<SourceCode>
\t\t<Methods>
\t\t\t<Method>
\t\t\t\t<Name>validateWrite</Name>
\t\t\t\t<Source><![CDATA[public boolean validateWrite() { ${opts.method ?? 'return true;'} }]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t</SourceCode>
\t<Label>${opts.label ?? '@ContosoExt:Rent'}</Label>
\t<Fields>
${opts.fields.map(f => `\t\t<AxTableField xmlns="" i:type="AxTableFieldString">\n\t\t\t<Name>${f}</Name>\n\t\t\t<ExtendedDataType>Name</ExtendedDataType>\n\t\t</AxTableField>`).join('\n')}
\t</Fields>
\t<Indexes>
${opts.index ? `\t\t<AxTableIndex>\n\t\t\t<Name>${opts.index}</Name>\n\t\t\t<Fields>\n\t\t\t\t<AxTableIndexField>\n\t\t\t\t\t<Name>${opts.fields[0]}</Name>\n\t\t\t\t\t<DataField>${opts.fields[0]}</DataField>\n\t\t\t\t</AxTableIndexField>\n\t\t\t</Fields>\n\t\t</AxTableIndex>` : ''}
\t</Indexes>
</AxTable>
`;

describe('namedElements / diffObjectXml', () => {
  it('keys elements by tag and name, below the root', () => {
    const { elements } = namedElements(table({ fields: ['RentId', 'Rate'], index: 'RentIdx' }));
    expect([...elements.keys()]).toEqual([
      'Method:validatewrite', 'AxTableField:rentid', 'AxTableField:rate', 'AxTableIndex:rentidx',
      'AxTableIndex:rentidx/AxTableIndexField:rentid',
    ]);
  });

  it('names added, removed and changed elements, and changed object properties', () => {
    const d = diffObjectXml(
      table({ fields: ['RentId', 'Rate'], index: 'RentIdx' }),
      table({ fields: ['RentId', 'Amount'], method: 'return false;', label: '@ContosoExt:Rental' }),
    );
    expect(d.added.map(e => e.name)).toEqual(['Amount']);
    expect(d.removed.map(e => e.name)).toEqual(['Rate', 'RentIdx']);
    expect(d.changed.map(e => e.name)).toEqual(['validateWrite']);
    expect(d.properties).toBe(true);
    expect(describeElementDiff(d)).toBe(
      '+field Amount, -field Rate, -index RentIdx, ~method validateWrite, properties',
    );
  });

  it('does not count a child change as a change of its parent', () => {
    const d = diffObjectXml(
      table({ fields: ['RentId'], index: 'RentIdx' }),
      table({ fields: ['RentId'], index: 'RentIdx', method: 'return false;' }),
    );
    expect(d.changed.map(e => e.name)).toEqual(['validateWrite']);
    expect(d.properties).toBe(false);
  });

  it('tells apart elements of one name under different parents', () => {
    const form = (okBody: string) => `<AxForm>
  <Name>ContosoRentForm</Name>
  <Design>
    <Controls>
      <AxFormControl xmlns="" i:type="AxFormButtonControl">
        <Name>ButtonCancel</Name>
        <Methods><Method><Name>clicked</Name><Source><![CDATA[void clicked() { super(); }]]></Source></Method></Methods>
      </AxFormControl>
      <AxFormControl xmlns="" i:type="AxFormButtonControl">
        <Name>ButtonOk</Name>
        <Methods><Method><Name>clicked</Name><Source><![CDATA[void clicked() { ${okBody} }]]></Source></Method></Methods>
      </AxFormControl>
    </Controls>
  </Design>
</AxForm>`;
    const d = diffObjectXml(form('super();'), form('super(); element.close();'));
    expect(describeElementDiff(d)).toBe('~method ButtonOk.clicked');
  });

  it('reports a reformatted file as unchanged', () => {
    const a = table({ fields: ['RentId'] });
    expect(describeElementDiff(diffObjectXml(a, a.replace(/\t/g, '    ')))).toBe('whitespace or order only');
  });
});

describe('aotPathParts / parseNameStatus', () => {
  it('reads package, model, folder and name off an object path', () => {
    expect(aotPathParts('Metadata/ContosoCore/ContosoExt/AxTable/ContosoRentTable.xml'))
      .toEqual({ packageName: 'ContosoCore', model: 'ContosoExt', axFolder: 'AxTable', name: 'ContosoRentTable' });
    expect(aotPathParts('Metadata/ContosoExt/ContosoExt/AxLabelFile/LabelResources/en-US/ContosoExt.en-US.label.txt')).toBeNull();
    expect(aotPathParts('Projects/ContosoExt/ContosoExt.rnrproj')).toBeNull();
  });

  it('parses git name-status rows, renames included', () => {
    expect(parseNameStatus('M\ta/AxClass/X.xml\nA\tb.xml\nD\tc.xml\nR087\told.xml\tnew.xml\n')).toEqual([
      { status: 'modified', file: 'a/AxClass/X.xml' },
      { status: 'added', file: 'b.xml' },
      { status: 'deleted', file: 'c.xml' },
      { status: 'renamed', oldFile: 'old.xml', file: 'new.xml' },
    ]);
  });
});

describe('readChangeSet + renderChangeSetSummary (real git)', () => {
  let dir: string;
  const run = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Contoso', '-c', 'user.email=dev@contoso.com', ...args], { cwd: dir, windowsHide: true });
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, 'utf-8');
  };
  const T = 'Metadata/ContosoExt/ContosoExt/AxTable/ContosoRentTable.xml';
  const C = 'Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentHelper.xml';
  const C2 = 'Metadata/ContosoExt/ContosoExt/AxClass/ContosoRentService.xml';

  beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'changeset-')));
    run('init', '-q', '-b', 'main');
    write(T, table({ fields: ['RentId', 'Rate'] }));
    write(C, '<AxClass><Name>ContosoRentHelper</Name><SourceCode><Declaration>class ContosoRentHelper {}</Declaration></SourceCode></AxClass>');
    run('add', '-A');
    run('commit', '-q', '-m', 'base');
  });

  afterEach(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('compares a branch with its merge base and the working tree with HEAD', async () => {
    run('checkout', '-q', '-b', 'feature');
    write(T, table({ fields: ['RentId', 'Amount'] }));
    run('commit', '-q', '-am', 'feature');
    // An uncommitted new class and a deleted one on top of the commit.
    write(C2, '<AxClass><Name>ContosoRentService</Name><SourceCode><Methods><Method><Name>run</Name><Source></Source></Method></Methods></SourceCode></AxClass>');
    fs.rmSync(path.join(dir, C));
    write('Metadata/ContosoExt/ContosoExt/AxLabelFile/LabelResources/en-US/ContosoExt.en-US.label.txt', 'Rent=Rent\n');
    const cs2 = await readChangeSet('main', [dir]);
    if ('error' in cs2) throw new Error(cs2.error);
    const text = await renderChangeSetSummary(cs2);
    expect(text).toContain('base main');
    expect(text).toContain('### ContosoExt');
    expect(text).toContain('| ContosoRentTable | AxTable | modified | +field Amount, -field Rate |');
    expect(text).toContain('| ContosoRentService | AxClass | added | 1 element(s) |');
    expect(text).toContain('| ContosoRentHelper | AxClass | deleted | – |');
    expect(text).toContain('1 label file(s)');
    expect(text).toContain('3 object(s) in 1 model(s): 1 added, 1 modified, 1 deleted, 0 renamed.');
  });

  it('uses the merge base, so a change made on main after the branch is not listed', async () => {
    run('checkout', '-q', '-b', 'feature');
    write(C2, '<AxClass><Name>ContosoRentService</Name></AxClass>');
    run('add', '-A');
    run('commit', '-q', '-m', 'feature');
    run('checkout', '-q', 'main');
    write(T, table({ fields: ['RentId', 'Rate', 'OnMainOnly'] }));
    run('commit', '-q', '-am', 'main moves on');
    run('checkout', '-q', 'feature');

    const cs = await readChangeSet('main', [dir]);
    if ('error' in cs) throw new Error(cs.error);
    expect(cs.mergeBase).toBe(true);
    expect(cs.objects.map(o => o.name)).toEqual(['ContosoRentService']);
    expect(await renderChangeSetSummary(cs)).toContain('main → merge base');
  });

  it('answers an unknown ref and a folder outside git with an error, not a throw', async () => {
    expect(await readChangeSet('no-such-branch', [dir])).toEqual({ error: expect.stringContaining('is not a commit') });
    expect(await readChangeSet('--output=x', [dir])).toEqual({ error: expect.stringContaining('not a usable git ref') });
    const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'changeset-nogit-')));
    try {
      const r = await readChangeSet('HEAD', [outside]);
      // A temp folder can sit inside a repository on a developer machine; only then is there no error.
      if ('error' in r) expect(r.error).toContain('no git work tree');
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
