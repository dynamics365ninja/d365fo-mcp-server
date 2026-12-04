import { describe, it, expect } from 'vitest';
import { clearRemovedIndexRoles } from '../../src/tools/xml/removedIndexRoles.js';

const table = (props: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoTmp</Name>
	<TableType>TempDB</TableType>
${props}
	<Fields />
</AxTable>
`;

describe('clearRemovedIndexRoles', () => {
  it('cuts Primary/Clustered/Replacement references to the removed index', () => {
    const xml = table(
      '\t<ClusteredIndex>RecIdIdx</ClusteredIndex>\n\t<PrimaryIndex>RecIdIdx</PrimaryIndex>\n\t<ReplacementKey>RecIdIdx</ReplacementKey>',
    );
    const r = clearRemovedIndexRoles(xml, 'recidIdx');
    expect(r?.cleared).toEqual(['PrimaryIndex', 'ClusteredIndex', 'ReplacementKey']);
    expect(r?.xml).not.toMatch(/PrimaryIndex|ClusteredIndex|ReplacementKey/);
    expect(r?.xml).toContain('<Fields />');
  });

  it('leaves references to other indexes alone', () => {
    const xml = table('\t<PrimaryIndex>OtherIdx</PrimaryIndex>');
    expect(clearRemovedIndexRoles(xml, 'RecIdIdx')).toBeNull();
  });
});
