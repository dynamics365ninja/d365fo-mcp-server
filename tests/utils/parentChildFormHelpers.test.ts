import { describe, it, expect } from 'vitest';
import { applyReadOnlyDataSources, removeFormLevelInit } from '../../src/utils/parentChildForm.js';
import { parseBpFindings } from '../../src/tools/sdlc/runBpCheck.js';

const method = (name: string, body: string, indent: string): string =>
  `${indent}<Method>\n${indent}\t<Name>${name}</Name>\n${indent}\t<Source><![CDATA[\n${body}\n]]></Source>\n${indent}</Method>\n`;

describe('removeFormLevelInit', () => {
  it('leaves a data source init alone when the form has none of its own', () => {
    const xml =
      `<AxForm xmlns="">\n\t<Name>F</Name>\n\t<SourceCode>\n\t\t<DataSources>\n\t\t\t<DataSource>\n\t\t\t\t<Name>Ds</Name>\n\t\t\t\t<Methods>\n` +
      method('init', '// TODO: x', '\t\t\t\t\t') +
      `\t\t\t\t</Methods>\n\t\t\t</DataSource>\n\t\t</DataSources>\n\t\t<Methods xmlns="" />\n\t</SourceCode>\n</AxForm>\n`;
    const r = removeFormLevelInit(xml);
    expect(r.existing).toBe('none');
    expect(r.xml).toBe(xml);
  });

  it('removes a form-level stub and keeps custom code', () => {
    const wrap = (m: string): string =>
      `<AxForm xmlns="">\n\t<SourceCode>\n\t\t<Methods xmlns="">\n${m}\t\t</Methods>\n\t</SourceCode>\n</AxForm>\n`;
    const stub = removeFormLevelInit(wrap(method('init', '// TODO: later', '\t\t\t')));
    expect(stub.existing).toBe('stub');
    expect(stub.xml).not.toContain('<Name>init</Name>');
    const custom = wrap(method('init', 'super();', '\t\t\t'));
    const kept = removeFormLevelInit(custom);
    expect(kept.existing).toBe('custom');
    expect(kept.xml).toBe(custom);
  });
});

describe('applyReadOnlyDataSources', () => {
  it('is not fooled by an AllowEdit inside a field and keeps the file indentation', () => {
    const xml =
      `<AxForm xmlns="">\n  <DataSources>\n    <AxFormDataSource xmlns="">\n      <Name>Hdr</Name>\n      <Table>ContosoHdr</Table>\n` +
      `      <Fields>\n        <AxFormDataSourceField>\n          <DataField>A</DataField>\n          <AllowEdit>Yes</AllowEdit>\n` +
      `        </AxFormDataSourceField>\n      </Fields>\n      <InsertIfEmpty>No</InsertIfEmpty>\n      <DataSourceLinks />\n` +
      `    </AxFormDataSource>\n  </DataSources>\n</AxForm>\n`;
    const out = applyReadOnlyDataSources(xml);
    expect(out).toContain('      <AllowCreate>No</AllowCreate>\n      <AllowDelete>No</AllowDelete>\n      <AllowEdit>No</AllowEdit>\n      <InsertIfEmpty>');
    expect(out).toContain('<AllowEdit>Yes</AllowEdit>');
  });
});

describe('parseBpFindings tally order', () => {
  it('drops a tally printed before its detail lines', () => {
    const out =
      'BPXmlDocNoDocumentationComments: 1\n' +
      "Warning: dynamics://Class/ContosoA/Method/m [BPXmlDocNoDocumentationComments] No documentation comments\n";
    const f = parseBpFindings(out).filter(x => x.moniker === 'BPXmlDocNoDocumentationComments');
    expect(f.every(x => !x.tallyOnly)).toBe(true);
  });
});
