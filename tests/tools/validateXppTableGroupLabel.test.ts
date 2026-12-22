/**
 * A table without a TableGroup or a Label compiles and deploys. The platform reads
 * a missing TableGroup as Miscellaneous, and shipped tables leave it out
 * (ASOHOrderClassTable, ApplicationSuite). So XML002 and XML003 are warnings: they
 * still show, but they no longer make validate_code report an error.
 */
import { describe, expect, it } from 'vitest';
import { runRules, validateXppTool } from '../../src/tools/analysis/validateXpp.js';

const TABLE_WITHOUT_GROUP_OR_LABEL = `
<AxTable>
  <Name>ContosoRentEquipmentClass</Name>
  <Fields>
    <AxTableField>
      <Name>ClassId</Name>
      <ExtendedDataType>Name</ExtendedDataType>
    </AxTableField>
  </Fields>
  <Indexes>
    <AxTableIndex>
      <Name>ClassIdx</Name>
      <AlternateKey>Yes</AlternateKey>
    </AxTableIndex>
  </Indexes>
</AxTable>`;

describe('XML002/XML003 — warnings, not errors', () => {
  it('reports a missing Label and TableGroup as warnings', () => {
    const hits = runRules(TABLE_WITHOUT_GROUP_OR_LABEL, 'xml-table')
      .filter(v => v.rule === 'XML002' || v.rule === 'XML003');
    expect(hits.map(v => `${v.rule}:${v.severity}`).sort()).toEqual(['XML002:warning', 'XML003:warning']);
  });

  it('says that leaving TableGroup out means Miscellaneous', () => {
    const hit = runRules(TABLE_WITHOUT_GROUP_OR_LABEL, 'xml-table').find(v => v.rule === 'XML003');
    expect(hit?.fix).toContain('Miscellaneous');
  });

  it('does not make the result an error on their own', async () => {
    const result = await validateXppTool({ code: TABLE_WITHOUT_GROUP_OR_LABEL, codeType: 'xml-table' });
    expect(result.isError).toBe(false);
  });
});
