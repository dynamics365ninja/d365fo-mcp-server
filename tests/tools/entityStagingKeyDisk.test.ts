/**
 * XML012 reads the staging table from the packages roots. The AxTable listing behind
 * that lookup is cached per root, so a staging table written after the first lookup
 * (generate the entity, then its staging table, then validate) must still be found.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xml012-roots-'));

vi.mock('../../src/utils/packagesRoot.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/utils/packagesRoot.js')>()),
  packagesRoots: () => [root],
}));

const { validateXppTool } = await import('../../src/tools/analysis/validateXpp.js');

const entityXml = `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentEquipmentEntity</Name>
	<SourceCode>
		<Declaration><![CDATA[
public class ContosoRentEquipmentEntity extends common
{
}
]]></Declaration>
	</SourceCode>
	<DataManagementEnabled>Yes</DataManagementEnabled>
	<DataManagementStagingTable>ContosoRentEquipmentStaging</DataManagementStagingTable>
	<PrimaryKey>EntityKey</PrimaryKey>
	<Keys>
		<AxDataEntityViewKey>
			<Name>EntityKey</Name>
			<Fields>
				<AxDataEntityViewKeyField><DataField>EquipmentId</DataField></AxDataEntityViewKeyField>
			</Fields>
		</AxDataEntityViewKey>
	</Keys>
</AxDataEntityView>`;

const stagingXml = `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentEquipmentStaging</Name>
	<Indexes>
		<AxTableIndex>
			<Name>StagingIdx</Name>
			<AlternateKey>Yes</AlternateKey>
			<Fields>
				<AxTableIndexField><DataField>DefinitionGroup</DataField></AxTableIndexField>
				<AxTableIndexField><DataField>ExecutionId</DataField></AxTableIndexField>
			</Fields>
		</AxTableIndex>
	</Indexes>
</AxTable>`;

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('XML012 reads a staging table written after the first lookup', () => {
  it('finds the table once it is on disk', async () => {
    const tablesDir = path.join(root, 'ContosoExt', 'ContosoExt', 'AxTable');
    fs.mkdirSync(tablesDir, { recursive: true });
    // First validation: no staging table yet, so no finding (and the listing is cached).
    const before = await validateXppTool({ code: entityXml, codeType: 'xml-any' });
    expect(before.content[0].text).not.toContain('XML012');

    fs.writeFileSync(path.join(tablesDir, 'ContosoRentEquipmentStaging.xml'), stagingXml);
    const after = await validateXppTool({ code: entityXml, codeType: 'xml-any' });
    expect(after.content[0].text).toContain('[XML012]');
  });
});
