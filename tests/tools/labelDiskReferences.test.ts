/**
 * Label where-used without the cross-reference database: find_references reads the
 * custom models' files from disk for the label id.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import path from 'path';
import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { findReferencesTool } from '../../src/tools/analysis/findReferences';
import {
  findLabelInText, labelTokenRegex, normalizeLabelToken, scanLabelReferencesOnDisk,
} from '../../src/tools/analysis/labelDiskReferences';

let root: string;
let files: string[];

function write(rel: string, text: string): string {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
  return full;
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'label-disk-'));
  files = [
    write('ContosoExt/ContosoExt/AxTable/ContosoRentEquipmentTable.xml', [
      '<AxTable>',
      '\t<Name>ContosoRentEquipmentTable</Name>',
      '\t<Label>@ContosoExt:RentEquipment</Label>',
      '\t<Fields>',
      '\t\t<AxTableField>',
      '\t\t\t<HelpText>@ContosoExt:RentEquipmentHelp</HelpText>',
      '\t\t</AxTableField>',
      '\t</Fields>',
      '</AxTable>',
    ].join('\n')),
    write('ContosoExt/ContosoExt/AxClass/ContosoRentController.xml', [
      '<AxClass>',
      '\t<SourceCode><Declaration><![CDATA[',
      'class ContosoRentController',
      '{',
      '    void run() { info("@ContosoExt:RentEquipment"); }',
      '}',
      ']]></Declaration></SourceCode>',
      '</AxClass>',
    ].join('\n')),
    write('ContosoExt/ContosoExt/AxEdt/ContosoRentId.xml', '<AxEdt><Label>@SYS12345</Label></AxEdt>'),
  ];
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const index = () => ({
  getCustomModels: () => ['ContosoExt'],
  getModelFilePaths: (m: string) => (m === 'ContosoExt' ? files : []),
});

describe('label token matching', () => {
  it('normalizes the target forms to the id as written in metadata', () => {
    expect(normalizeLabelToken('/Labels/@ContosoExt:Name')).toBe('@ContosoExt:Name');
    expect(normalizeLabelToken('SYS12345')).toBe('@SYS12345');
  });

  it('matches whole ids only', () => {
    expect('@SYS1234'.match(labelTokenRegex('@SYS123'))).toBeNull();
    expect('<Label>@SYS123</Label>'.match(labelTokenRegex('@SYS123'))).toHaveLength(1);
    expect('@ContosoExt:RentEquipmentHelp'.match(labelTokenRegex('@ContosoExt:RentEquipment'))).toBeNull();
  });

  it('names the XML property and keeps code lines', () => {
    const r = findLabelInText('<Label>@ContosoExt:A</Label>\n  info("@ContosoExt:A");', '@ContosoExt:A');
    expect(r.count).toBe(2);
    expect(r.places).toEqual(['Label', 'info("@ContosoExt:A");']);
  });
});

describe('scanLabelReferencesOnDisk', () => {
  it('finds metadata and code uses in the custom models', async () => {
    const scan = await scanLabelReferencesOnDisk('@ContosoExt:RentEquipment', index());
    expect(scan.filesRead).toBe(3);
    expect(scan.hits.map(h => `${h.objectType}/${h.objectName}`)).toEqual([
      'AxClass/ContosoRentController', 'AxTable/ContosoRentEquipmentTable',
    ]);
    expect(scan.hits.find(h => h.objectType === 'AxTable')!.places).toEqual(['Label']);
  });

  it('reads package-relative indexed paths against the packages root', async () => {
    // The index stores custom-model files as "Package/Model/AxClass/X.xml"; read against the
    // process cwd, none of them opened and the scan reported nothing.
    const relative = {
      getCustomModels: () => ['ContosoExt'],
      getModelFilePaths: () => files.map(f => path.relative(root, f)),
    };
    const scan = await scanLabelReferencesOnDisk('@ContosoExt:RentEquipment', relative, undefined, undefined, [root]);
    expect(scan.filesRead).toBe(3);
    expect(scan.hits.map(h => h.objectName)).toEqual(['ContosoRentController', 'ContosoRentEquipmentTable']);
  });

  it('stops at the file cap and says so', async () => {
    const scan = await scanLabelReferencesOnDisk('@SYS12345', index(), undefined, 1);
    expect(scan.truncated).toBe(true);
    expect(scan.filesRead).toBe(1);
  });
});

describe('find_references on a label without the xref database', () => {
  const request = (name: string, scope?: string): CallToolRequest => ({
    method: 'tools/call',
    params: { name: 'find_references', arguments: { targetName: name, targetType: 'label', ...(scope ? { scope } : {}) } },
  } as CallToolRequest);

  it('answers from the custom models on disk and says it is partial', async () => {
    const ctx: any = { symbolIndex: index(), bridge: { isReady: true, xrefAvailable: false } };
    const result = await findReferencesTool(request('@ContosoExt:RentEquipment'), ctx);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('**Total References Found:** 2 in 2 object(s)');
    expect(text).toContain('Partial answer');
    expect(text).toContain('Standard models are not searched');
    expect(text).toContain('`ContosoRentEquipmentTable` (ContosoExt)');
    expect(result.isError).toBeFalsy();
  });

  it('keeps the old answer for scope "standard"', async () => {
    const ctx: any = { symbolIndex: index(), bridge: { isReady: true, xrefAvailable: false } };
    const result = await findReferencesTool(request('@ContosoExt:RentEquipment', 'standard'), ctx);
    expect((result.content[0] as { text: string }).text).toContain('requires the cross-reference database');
  });
});
