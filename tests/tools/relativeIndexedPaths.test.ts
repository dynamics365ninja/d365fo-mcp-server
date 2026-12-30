/**
 * A full build stores the files of a custom model package-relative
 * ("Package/Model/AxEnum/X.xml", see sourcePathReplacer in scripts/extract-metadata.ts).
 * Every reader that opens such a file must resolve it against the packages root: read
 * against the process cwd it does not open, and the readers below took that silently for
 * "nothing there". run_bp_check has its own case in runBpCheck.test.ts.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'relative-paths-'));

vi.mock('../../src/utils/packagesRoot.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/utils/packagesRoot.js')>();
  return { ...actual, resolveIndexedFilePath: (file: string) => actual.resolveIndexedFilePath(file, { roots: [root] }) };
});

const { XppSymbolIndex } = await import('../../src/metadata/symbolIndex.js');
const { XppMetadataParser } = await import('../../src/metadata/xmlParser.js');
const { auditLabelsTool } = await import('../../src/tools/analysis/auditLabels.js');
const { findReferencesTool } = await import('../../src/tools/analysis/findReferences.js');
const { getMethodSignatureTool } = await import('../../src/tools/knowledge/methodSignature.js');
const { classInfoTool } = await import('../../src/tools/readers/classInfo.js');
const { lookupModelFieldEdt } = await import('../../src/tools/smart/generateSmartTable.js');
const { entityLabelNote } = await import('../../src/tools/write/entityLabelNote.js');
const { resolveXppReferences } = await import('../../src/tools/write/resolveReferences.js');
const { readClassSource } = await import('../../src/resources/classResource.js');
const { registerCodeReviewPrompt } = await import('../../src/prompts/codeReview.js');

const MODEL = 'ContosoExt';
let index: InstanceType<typeof XppSymbolIndex>;
let context: any;

/** Write an AOT file below the packages root; returns the path as a full build stores it. */
function aotFile(folder: string, name: string, xml: string): string {
  const file = path.join(root, MODEL, MODEL, folder, `${name}.xml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, xml);
  return `${MODEL}/${MODEL}/${folder}/${name}.xml`;
}

const add = (symbol: Record<string, unknown>) => index.addSymbol({ model: MODEL, ...symbol } as any);
const request = (name: string, args: Record<string, unknown>) => ({ method: 'tools/call', params: { name, arguments: args } }) as any;
const textOf = (result: any): string => result.content[0].text;

const entity = (name: string, dataManagement: string) =>
  `<AxDataEntityView><Name>${name}</Name><Label>@ContosoExt:RentTitle</Label>` +
  `<DataManagementEnabled>${dataManagement}</DataManagementEnabled></AxDataEntityView>`;

// The call is past line ten: the index keeps only the first ten lines as a preview.
const RUN_SOURCE = `public void run(int _days = 1)\n{\n${'    // step\n'.repeat(12)}    this.run(2);\n    info("body of run");\n}`;

beforeAll(() => {
  index = new XppSymbolIndex(':memory:', ':memory:');

  add({ name: 'ContosoRentStatus', type: 'enum', filePath: aotFile('AxEnum', 'ContosoRentStatus',
    '<AxEnum><Name>ContosoRentStatus</Name><EnumValues><AxEnumValue><Name>Open</Name></AxEnumValue></EnumValues></AxEnum>') });
  add({ name: 'ContosoRentStatus.Extension', type: 'enum-extension', parentName: 'ContosoRentStatus',
    filePath: aotFile('AxEnumExtension', 'ContosoRentStatus.Extension',
      '<AxEnumExtension><Name>ContosoRentStatus.Extension</Name><EnumValues><AxEnumValue><Name>Returned</Name></AxEnumValue></EnumValues></AxEnumExtension>') });

  const table = aotFile('AxTable', 'ContosoRentTable',
    '<AxTable><Name>ContosoRentTable</Name><Label>@ContosoExt:RentTitle</Label><Fields>' +
    '<AxTableField xmlns="" i:type="AxTableFieldString"><Name>RentId</Name><ExtendedDataType>ContosoRentId</ExtendedDataType></AxTableField>' +
    '</Fields></AxTable>');
  add({ name: 'ContosoRentTable', type: 'table', filePath: table });
  add({ name: 'RentId', type: 'field', parentName: 'ContosoRentTable', filePath: table });

  const cls = aotFile('AxClass', 'ContosoRentHelper',
    '<AxClass><Name>ContosoRentHelper</Name><SourceCode><Declaration><![CDATA[public class ContosoRentHelper\n{\n}]]></Declaration>' +
    `<Methods><Method><Name>run</Name><Source><![CDATA[${RUN_SOURCE}]]></Source></Method></Methods></SourceCode></AxClass>`);
  add({ name: 'ContosoRentHelper', type: 'class', filePath: cls });
  add({ name: 'run', type: 'method', parentName: 'ContosoRentHelper', filePath: cls });

  add({ name: 'ContosoRentEntity', type: 'view', signature: 'data-entity', description: '@ContosoExt:RentTitle',
    filePath: aotFile('AxDataEntityView', 'ContosoRentEntity', entity('ContosoRentEntity', 'No')) });

  const labelFile = path.join(root, MODEL, MODEL, 'AxLabelFile', 'LabelResources', 'en-US', 'ContosoExt.en-US.label.txt');
  fs.mkdirSync(path.dirname(labelFile), { recursive: true });
  fs.writeFileSync(labelFile, 'RentTitle=Rental\nUnused=Never used\n');
  index.bulkAddLabels(['RentTitle', 'Unused'].map(labelId => (
    { labelId, labelFileId: 'ContosoExt', model: MODEL, language: 'en-US', text: labelId, filePath: labelFile })) as any);

  const symbolIndex = Object.assign(Object.create(index), { getCustomModels: () => [MODEL] });
  context = { symbolIndex, parser: new XppMetadataParser() };
});

afterAll(() => {
  index.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('readers of package-relative indexed paths', () => {
  it('labels audit counts the labels the model uses', async () => {
    const text = textOf(await auditLabelsTool(request('labels', { model: MODEL }), context));
    expect(text).toContain('- Not referenced from any custom-model file: 1 (Unused)');
  });

  it('validate_code checks the values of an enum and of its extension', () => {
    const check = (value: string) => resolveXppReferences(`int i = ContosoRentStatus::${value};`, { db: index.getReadDb() } as any)
      .violations.map(v => v.kind);
    expect(check('Open')).toEqual([]);
    expect(check('Returned')).toEqual([]);
    expect(check('Nope')).toEqual(['unknown-enum-value']);
  });

  it('a new table field takes the EDT the model already uses for that name', () => {
    expect(lookupModelFieldEdt('RentId', index.getReadDb(), MODEL)).toBe('ContosoRentId');
  });

  it('an entity outside data management gives no duplicate label note', () => {
    expect(entityLabelNote(entity('ContosoOtherEntity', 'Yes'), 'ContosoOtherEntity', index)).toBe('');
  });

  it('find_references finds a call after the tenth line of the declaring type', async () => {
    const text = textOf(await findReferencesTool(
      request('find_references', { targetName: 'ContosoRentHelper.run', targetType: 'method' }), context));
    expect(text).toContain('**Total References Found:** 1');
    expect(text).toContain('**Caller:** ContosoRentHelper');
  });

  it('get_object_info reads the method bodies of a class', async () => {
    const text = textOf(await classInfoTool(request('get_class_info', { className: 'ContosoRentHelper', compact: false }), context));
    expect(text).toContain('// step');
  });

  it('the signature comes from the file', async () => {
    const text = textOf(await getMethodSignatureTool(
      request('get_method_signature', { className: 'ContosoRentHelper', methodName: 'run' }), context));
    expect(text).toContain('_days = 1');
  });

  it('the class resource returns the source', async () => {
    expect(await readClassSource(context, 'xpp://class/ContosoRentHelper')).toContain('body of run');
  });

  it('the class explanation prompt carries the source', async () => {
    const handlers: Array<(request: any) => Promise<any>> = [];
    registerCodeReviewPrompt({ setRequestHandler: (_schema: unknown, handler: any) => handlers.push(handler) } as any, context);
    const answers = await Promise.all(handlers.map(h =>
      h({ method: 'prompts/get', params: { name: 'xpp_explain_class', arguments: { className: 'ContosoRentHelper' } } })));
    expect(JSON.stringify(answers)).toContain('body of run');
  });
});
