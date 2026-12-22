import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  closureOf, namesUsedByModel, namesUsedIn, referenceUsage, renderReferenceUsage,
} from '../../src/metadata/modelReferenceUsage';

const cls = (name: string, code: string) =>
  `<AxClass><Name>${name}</Name><SourceCode><Declaration><![CDATA[class ${name}\n{\n}]]></Declaration>` +
  `<Methods><Method><Name>run</Name><Source><![CDATA[${code}]]></Source></Method></Methods></SourceCode></AxClass>`;

describe('namesUsedIn', () => {
  it('takes types from code, type properties and the extended object, not members, comments or strings', () => {
    const names = namesUsedIn(cls('ContosoRentHelper',
      'public void run() { CustTable cust = CustTable::find("ContosoString"); cust.Name = NoYes::Yes; // InventTable\n }'),
    'ContosoRentHelper', 'AxClass');
    expect(names.has('CustTable')).toBe(true);
    expect(names.has('NoYes')).toBe(true);
    expect(names.has('find')).toBe(false);
    expect(names.has('Name')).toBe(false);
    expect(names.has('Yes')).toBe(false);
    expect(names.has('InventTable')).toBe(false);
    expect(names.has('ContosoString')).toBe(false);

    expect(namesUsedIn('<AxTableExtension><Name>SalesTable.ContosoExt</Name><Fields><AxTableField><Name>ContosoRate</Name>' +
      '<ExtendedDataType>AmountMST</ExtendedDataType></AxTableField></Fields></AxTableExtension>', 'SalesTable.ContosoExt', 'AxTableExtension'))
      .toEqual(new Set(['SalesTable', 'AmountMST']));
  });
});

describe('namesUsedIn: names that are not types', () => {
  it('skips identifierStr arguments and the member argument of fieldStr and methodStr', () => {
    const names = namesUsedIn(cls('ContosoRentContract',
      '[DataMemberAttribute(identifierStr(Address))] public void run() { fieldStr(CustTable, AccountNum); methodStr(ContosoRentHelper, Postpone); }'),
    'ContosoRentContract', 'AxClass');
    expect(names.has('Address')).toBe(false);
    expect(names.has('AccountNum')).toBe(false);
    expect(names.has('Postpone')).toBe(false);
    expect(names.has('CustTable')).toBe(true);
    expect(names.has('ContosoRentHelper')).toBe(true);
  });
});

describe('closureOf', () => {
  it('follows references transitively and survives a cycle', () => {
    const refs: Record<string, string[]> = { ContosoExt: ['ContosoCore'], ContosoCore: ['ApplicationSuite', 'ContosoExt'], ApplicationSuite: ['ApplicationPlatform'] };
    expect([...closureOf(['ContosoExt'], p => refs[p] ?? [])].sort())
      .toEqual(['applicationplatform', 'applicationsuite', 'contosocore', 'contosoext']);
  });
});

describe('referenceUsage', () => {
  const refs: Record<string, string[]> = {
    ContosoExt: ['ApplicationSuite', 'ContosoTools', 'Directory'],
    ApplicationSuite: ['ApplicationFoundation', 'ApplicationPlatform'],
    ApplicationFoundation: ['ApplicationPlatform'],
    ContosoTools: ['ApplicationPlatform'],
  };
  const declared: Record<string, string[]> = {
    CustTable: ['Foundation'], NoYes: ['ApplicationPlatform'], Global: ['ApplicationPlatform'],
    WHSLoadTable: ['WarehouseAndTransportation'], ContosoRentTable: ['ContosoExt'],
  };
  const packageOfModel = (m: string) => ({
    Foundation: 'ApplicationSuite', ApplicationPlatform: 'ApplicationPlatform', WarehouseAndTransportation: 'ApplicationSuite2',
    ContosoExt: 'ContosoExt', Directory: 'Directory',
  } as Record<string, string>)[m];

  it('finds a used package no reference reaches and a reference nothing uses', () => {
    const used = new Map([
      ['CustTable', 'ContosoRentHelper'], ['NoYes', 'ContosoRentHelper'], ['WHSLoadTable', 'ContosoRentLoad'],
      ['ContosoRentTable', 'ContosoRentHelper'], ['rent', 'ContosoRentHelper'],
    ]);
    const u = referenceUsage({
      packageName: 'ContosoExt', references: refs.ContosoExt, referencesOf: p => refs[p] ?? [], packageOfModel, used,
      declaringModels: names => new Map(names.filter(n => declared[n]).map(n => [n, declared[n]])),
    });
    expect(u.missing).toEqual([{ packageName: 'ApplicationSuite2', types: [{ type: 'WHSLoadTable', usedIn: 'ContosoRentLoad' }] }]);
    // ContosoTools reaches only ApplicationPlatform, which ApplicationSuite brings in too: dropping
    // it loses nothing, so it is unused with Directory. ("Reaches a used package" counted it as
    // used, and since nearly every package reaches ApplicationPlatform, nothing was ever unused.)
    expect(u.unused).toEqual(['ContosoTools', 'Directory']);
    expect(u.unresolved).toBe(1);
    const text = renderReferenceUsage(u, refs.ContosoExt, 3, false).join('\n');
    expect(text).toContain('- ❌ ApplicationSuite2: 1 type(s), e.g. WHSLoadTable (in ContosoRentLoad)');
    expect(text).toContain('- ⚠️ Directory');
    expect(text).toContain('Used references: ApplicationSuite (1 type).');
  });

  it('does not report two references that both bring in a used package as unused together', () => {
    const twin: Record<string, string[]> = { ContosoA: ['ApplicationPlatform'], ContosoB: ['ApplicationPlatform'] };
    const u = referenceUsage({
      packageName: 'ContosoExt', references: ['ContosoA', 'ContosoB'], referencesOf: p => twin[p] ?? [], packageOfModel,
      used: new Map([['NoYes', 'X']]),
      declaringModels: names => new Map(names.map(n => [n, declared[n] ?? []])),
    });
    expect(u.unused).toEqual(['ContosoA']);
  });

  it('says everything is in order when it is', () => {
    const u = referenceUsage({
      packageName: 'ContosoExt', references: ['ApplicationSuite'], referencesOf: p => refs[p] ?? [], packageOfModel,
      used: new Map([['CustTable', 'X']]),
      declaringModels: names => new Map(names.map(n => [n, declared[n] ?? []])),
    });
    expect(renderReferenceUsage(u, ['ApplicationSuite'], 1, false).join('\n')).toContain('✅ Every reference is used');
  });
});

describe('namesUsedByModel', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refusage-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('reads every object file, leaves the model\'s own objects and its label files out', async () => {
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    write('AxClass/ContosoRentHelper.xml', cls('ContosoRentHelper', 'public void run() { ContosoRentTable r; CustTable c; }'));
    write('AxTable/ContosoRentTable.xml', '<AxTable><Name>ContosoRentTable</Name><Fields><AxTableField><Name>Rate</Name><ExtendedDataType>AmountMST</ExtendedDataType></AxTableField></Fields></AxTable>');
    write('AxLabelFile/ContosoExt_en-US.xml', '<AxLabelFile><Name>ContosoExt_en-US</Name><LabelContentFileName>CustTable</LabelContentFileName></AxLabelFile>');
    const { names, files } = await namesUsedByModel(dir);
    expect(files).toBe(2);
    expect([...names.keys()].sort()).toEqual(['AmountMST', 'CustTable', 'class', 'public', 'run', 'void']);
    expect(names.get('CustTable')).toBe('ContosoRentHelper');
  });
});
