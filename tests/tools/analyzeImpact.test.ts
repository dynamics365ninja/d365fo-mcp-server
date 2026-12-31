/**
 * analyze_code(mode="impact"): sync level, users, removed elements still used and the security
 * chain of entry points, over a change set in a real git repo in a temp folder.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ws = vi.hoisted(() => ({ repo: '' }));
vi.mock('../../src/utils/configManager.js', () => ({
  getConfigManager: () => ({
    getWorkspacePath: () => ws.repo,
    getProjectPath: async () => null,
    getCustomPackagesPath: async () => null,
  }),
}));

import { analyzeCodeTool } from '../../src/tools/analysis/analyzeCode';
import { syncImpact, namedBy, subjectOf } from '../../src/tools/analysis/analyzeImpact';
import { diffObjectXml } from '../../src/tools/sdlc/changeSetSummary';

const table = (fields: string[], methods: string[] = []) => `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentTable</Name>
\t<SourceCode>
\t\t<Methods>
${methods.map(m => `\t\t\t<Method>\n\t\t\t\t<Name>${m}</Name>\n\t\t\t\t<Source><![CDATA[public void ${m}() {}]]></Source>\n\t\t\t</Method>`).join('\n')}
\t\t</Methods>
\t</SourceCode>
\t<Fields>
${fields.map(f => `\t\t<AxTableField xmlns="" i:type="AxTableFieldString">\n\t\t\t<Name>${f}</Name>\n\t\t</AxTableField>`).join('\n')}
\t</Fields>
</AxTable>
`;
const cls = (name: string, body: string) =>
  `<AxClass><Name>${name}</Name><SourceCode><Declaration><![CDATA[class ${name} {}]]></Declaration>` +
  `<Methods><Method><Name>run</Name><Source><![CDATA[public void run() { ${body} }]]></Source></Method></Methods></SourceCode></AxClass>`;

describe('syncImpact', () => {
  const mod = (axFolder: string) => ({ status: 'modified' as const, axFolder });
  it('grades a schema change by what it does to the data', () => {
    expect(syncImpact(mod('AxClass'), undefined).level).toBe('none');
    expect(syncImpact({ status: 'added', axFolder: 'AxTable' }).text).toBe('sync: new');
    expect(syncImpact({ status: 'deleted', axFolder: 'AxTable' }).level).toBe('destructive');
    expect(syncImpact(mod('AxTable'), diffObjectXml(table(['RentId']), table(['RentId'], ['validateWrite']))))
      .toEqual({ level: 'none', text: 'none, code only' });
    expect(syncImpact(mod('AxTable'), diffObjectXml(table(['RentId']), table(['RentId', 'Amount']))))
      .toEqual({ level: 'additive', text: 'sync, adds field Amount' });
    expect(syncImpact(mod('AxTable'), diffObjectXml(table(['RentId', 'Rate']), table(['RentId']))))
      .toEqual({ level: 'destructive', text: '⚠️ sync, removes field Rate' });
  });

  // Only a table stores rows: a dropped view, entity, EDT or enum, or a removed index, loses
  // no data, and a "destructive, its data goes" warning there sends the agent after nothing.
  it('does not call a removal destructive when no stored data goes with it', () => {
    for (const axFolder of ['AxDataEntityView', 'AxView', 'AxEnum', 'AxEdt']) {
      expect(syncImpact({ status: 'deleted', axFolder }).level, axFolder).toBe('additive');
      expect(syncImpact({ status: 'renamed', axFolder }).level, axFolder).toBe('additive');
    }
    expect(syncImpact({ status: 'deleted', axFolder: 'AxTableExtension' }).level).toBe('destructive');
    const withIndex = (idx: string[]) => table(['RentId']).replace('\t</Fields>',
      `\t</Fields>\n\t<Indexes>\n${idx.map(i => `\t\t<AxTableIndex>\n\t\t\t<Name>${i}</Name>\n\t\t</AxTableIndex>`).join('\n')}\n\t</Indexes>`);
    const idx = syncImpact(mod('AxTable'), diffObjectXml(withIndex(['RentIdx']), withIndex([])));
    expect(idx.level).toBe('additive');
    expect(idx.text).toContain('removes index RentIdx');
  });
});

describe('namedBy / subjectOf', () => {
  it('matches whole identifiers, case-insensitively', () => {
    const files = [
      { rel: 'a/AxClass/A.xml', text: 'ContosoRentTable rent; rent.RATE = 1;' },
      { rel: 'a/AxClass/B.xml', text: 'ContosoRentTableHistory h;' },
    ];
    const m = namedBy(files, ['ContosoRentTable', 'Rate']);
    expect(m.get('contosorenttable')).toEqual(['a/AxClass/A.xml']);
    expect(m.get('rate')).toEqual(['a/AxClass/A.xml']);
  });
  it('names an extension by what it extends', () => {
    expect(subjectOf({ axFolder: 'AxTableExtension', name: 'CustTable.ContosoExt' })).toBe('CustTable');
    expect(subjectOf({ axFolder: 'AxTable', name: 'ContosoRentTable' })).toBe('ContosoRentTable');
  });
});

describe('analyze_code(mode="impact") over a real repo', () => {
  const M = 'Metadata/ContosoExt/ContosoExt';
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Contoso', '-c', 'user.email=dev@contoso.com', ...args], { cwd: ws.repo, windowsHide: true });
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(ws.repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws.repo, rel), text, 'utf-8');
  };
  const run = async (args: Record<string, unknown> = {}) => {
    const r: any = await analyzeCodeTool(
      { method: 'tools/call', params: { name: 'analyze_code', arguments: { mode: 'impact', ...args } } } as any, {} as any);
    return { text: r.content[0].text as string, isError: r.isError };
  };
  const row = (text: string, name: string) => text.split('\n').find(l => l.startsWith(`| ${name} |`)) ?? '';

  beforeEach(() => {
    ws.repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'impact-')));
    git('init', '-q', '-b', 'main');
    write(`${M}/AxTable/ContosoRentTable.xml`, table(['RentId', 'Rate']));
    write(`${M}/AxClass/ContosoRentHelper.xml`, cls('ContosoRentHelper', 'ContosoRentTable rent; rent.Rate = 2;'));
    write(`${M}/AxClass/ContosoRentReader.xml`, cls('ContosoRentReader', 'ContosoRentTable rent; info(rent.RentId);'));
    write(`${M}/AxClass/ContosoUnrelated.xml`, cls('ContosoUnrelated', 'CustTable cust;'));
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
  });

  afterEach(() => {
    try { fs.rmSync(ws.repo, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('reports a destructive sync, the users, the code still using a removed field, and an unprivileged menu item', async () => {
    write(`${M}/AxTable/ContosoRentTable.xml`, table(['RentId']));
    write(`${M}/AxMenuItemDisplay/ContosoRentMenu.xml`,
      '<AxMenuItemDisplay><Name>ContosoRentMenu</Name><Object>ContosoRentForm</Object></AxMenuItemDisplay>');
    const { text, isError } = await run();
    expect(isError).toBeUndefined();
    expect(text).toContain('Impact of the changes since HEAD — 2 object(s)');
    expect(row(text, 'ContosoRentTable')).toContain('⚠️ sync, removes field Rate');
    expect(row(text, 'ContosoRentTable')).toContain('2: ContosoRentHelper, ContosoRentReader');
    expect(row(text, 'ContosoRentMenu')).toContain('❌ in no privilege');
    expect(text).toContain('❌ ContosoRentTable: removed field Rate is still named by 1: ContosoRentHelper');
    expect(text).not.toContain('ContosoUnrelated');
    expect(text).toContain('DB sync: needed, ⚠️ destructive');
    expect(text).toContain('Entry points: ❌ 1 reach no role (ContosoRentMenu)');
  });

  it('says a method-only change needs no sync, against a branch base', async () => {
    git('checkout', '-q', '-b', 'feature');
    write(`${M}/AxTable/ContosoRentTable.xml`, table(['RentId', 'Rate'], ['validateWrite']));
    git('commit', '-q', '-am', 'method');
    const { text } = await run({ changedSince: 'main' });
    expect(row(text, 'ContosoRentTable')).toContain('none, code only');
    expect(text).toContain('DB sync: not needed');
    expect(text).toContain('Entry points: none changed.');
  });

  it('answers an unknown ref with an error', async () => {
    const { text, isError } = await run({ changedSince: 'no-such-ref' });
    expect(isError).toBe(true);
    expect(text).toContain('is not a commit');
  });

  it('says so when nothing changed', async () => {
    expect((await run()).text).toContain('No AOT object changed in ');
  });
});
