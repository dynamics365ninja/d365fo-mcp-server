/**
 * The cross-reference database must say when it does not cover the custom models.
 *
 * With no xppConfigName the server takes the newest XPP config on the machine. With
 * several environments on one machine that can be another environment's database, and
 * its answers left the custom extensions out without a word (16 returned where the code
 * had 21). Nothing compared the database's [Modules] with the custom models.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import {
  clearXrefCoverageCache, compareCoverage, coverageSummary, getXrefCoverage, withCoverageWarning,
} from '../../src/xref/xrefCoverage.js';
import { findReferencesTool, withCoverageGap } from '../../src/tools/analysis/findReferences.js';
import { XppSymbolIndex } from '../../src/metadata/symbolIndex.js';
import { READ_SERVICE_CS, readStripped, methodBody } from '../bridge/csharpSource';
import * as fs from 'fs';
import * as path from 'path';

const env = { ...process.env };
beforeEach(() => {
  clearXrefCoverageCache();
  process.env.CUSTOM_MODELS = 'ContosoExt,ContosoCore';
  delete process.env.D365FO_MODEL_NAME;
});
afterEach(() => { process.env = { ...env }; });

const source = (modules: string[] | Error) => {
  const listModules = vi.fn(async () => { if (modules instanceof Error) throw modules; return modules; });
  return { s: { isReady: true, xrefAvailable: true, listModules } as any, listModules };
};

describe('compareCoverage', () => {
  it('names the custom models with no module, matching case-insensitively and by package', () => {
    expect(compareCoverage(['ApplicationSuite', 'contosoext'], ['ContosoExt', 'ContosoCore'])).toEqual(['ContosoCore']);
    expect(compareCoverage(['ContosoPackage'], ['ContosoCore'], m => (m === 'ContosoCore' ? 'ContosoPackage' : undefined)))
      .toEqual([]);
  });
});

describe('getXrefCoverage', () => {
  it('runs one Modules query per source and reports what is missing', async () => {
    const { s, listModules } = source(['ApplicationSuite', 'ContosoExt']);
    const a = await getXrefCoverage(s);
    const b = await getXrefCoverage(s);
    expect(listModules).toHaveBeenCalledTimes(1);
    expect(a?.missing).toEqual(['ContosoCore']);
    expect(b?.missing).toEqual(['ContosoCore']);
    expect(coverageSummary(a)).toContain('MISSING 1 of 2 custom model(s): ContosoCore');
  });

  it('does not cache a failed query as covered', async () => {
    const { s, listModules } = source(new Error('down'));
    expect(await getXrefCoverage(s)).toBeNull();
    await getXrefCoverage(s);
    expect(listModules).toHaveBeenCalledTimes(2);
  });

  it('finds a model by its package, which the index holds only in the file path', async () => {
    const ix = new XppSymbolIndex(':memory:', ':memory:');
    ix.addSymbol({ name: 'ContosoJob', type: 'class', model: 'ContosoCore',
      filePath: 'K:\\PackagesLocalDirectory\\ContosoPackage\\ContosoCore\\AxClass\\ContosoJob.xml' });
    const cov = await getXrefCoverage(source(['ContosoPackage', 'ContosoExt']).s, ix.getReadDb());
    expect(cov?.missing).toEqual([]);
    ix.close();
  });

  it('answers null without a cross-reference source or custom models', async () => {
    expect(await getXrefCoverage(undefined)).toBeNull();
    process.env.CUSTOM_MODELS = '';
    expect(await getXrefCoverage(source(['X']).s)).toBeNull();
  });
});

describe('affected answers', () => {
  const cov = { source: 'x', modules: ['ApplicationSuite'], missing: ['ContosoExt'], checked: ['ContosoExt'] };

  it('a cross-reference answer gets the warning', () => {
    const r = withCoverageWarning({ content: [{ type: 'text', text: 'Found 3 extension(s)' }] }, cov);
    expect(r.content[0].text).toMatch(/no references for the custom model\(s\) `ContosoExt`/);
    expect(withCoverageWarning({ content: [{ type: 'text', text: 'ok' }] }, { ...cov, missing: [] }).content[0].text).toBe('ok');
  });

  it('find_references adds the index matches of the missing models, past the ten-line preview', () => {
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    const body = ['public void run()', '{'].concat(Array(15).fill('    info("x");'), ['    CustTable::find("1");', '}']).join('\n');
    ix.addSymbol({ name: 'run', type: 'method', parentName: 'ContosoCustJob', model: 'ContosoExt', filePath: 'K:\\a.xml',
      source: body, sourceSnippet: body.split('\n').slice(0, 10).join('\n') });
    ix.addSymbol({ name: 'run', type: 'method', parentName: 'CustOther', model: 'ApplicationSuite', filePath: 'K:\\b.xml',
      source: 'void run() { CustTable::find(""); }' });
    const r = withCoverageGap({ content: [{ type: 'text', text: '# References to `CustTable`' }] }, cov, ix.getReadDb(), 'CustTable', 50);
    expect(r.content[0].text).toContain('From the symbol index: ContosoExt');
    expect(r.content[0].text).toContain('- ContosoCustJob.run [ContosoExt]');
    expect(r.content[0].text).not.toContain('CustOther');
    ix.close();
  });
});

describe('a zero from a database that misses a custom model', () => {
  it('carries the warning and the index matches', async () => {
    process.env.CUSTOM_MODELS = 'ContosoExt';
    const ix: any = new XppSymbolIndex(':memory:', ':memory:');
    ix.addSymbol({ name: 'CustTable', type: 'table', model: 'ApplicationSuite', filePath: 'K:\\t.xml' });
    ix.addSymbol({ name: 'find', type: 'method', parentName: 'CustTable', model: 'ApplicationSuite', filePath: 'K:\\t.xml', source: 'static CustTable find() { }' });
    ix.addSymbol({ name: 'run', type: 'method', parentName: 'ContosoCustJob', model: 'ContosoExt', filePath: 'K:\\a.xml',
      source: 'void run() { CustTable::find("1"); }' });
    const bridge = { ...source(['ApplicationSuite']).s, findReferences: vi.fn(async () => ({ count: 0, references: [] })) };
    const r: any = await findReferencesTool(
      { params: { name: 'find_references', arguments: { targetName: 'CustTable.find', targetType: 'method' } } } as any,
      { symbolIndex: ix, bridge } as any);
    expect(bridge.findReferences).toHaveBeenCalled();
    expect(r.content[0].text).toMatch(/no references for the custom model\(s\) `ContosoExt`/);
    expect(r.content[0].text).toContain('- ContosoCustJob.run [ContosoExt]');
    ix.close();
  });
});

describe('the bridge lists its modules', () => {
  it('ListModules reads [Modules] and the dispatcher routes listxrefmodules', () => {
    const xref = readStripped(READ_SERVICE_CS.replace('MetadataReadService', 'CrossReferenceService'));
    expect(methodBody(xref, 'public object ListModules(')).toContain('SELECT [Module] FROM [Modules]');
    const dispatcher = fs.readFileSync(
      path.join(__dirname, '..', '..', 'bridge', 'D365MetadataBridge', 'Protocol', 'RequestDispatcher.cs'), 'utf-8');
    expect(dispatcher).toContain('case "listxrefmodules":');
  });
});
