import { describe, it, expect } from 'vitest';
import { runRules, validateXppTool } from '../../src/tools/analysis/validateXpp.js';
import { checkStagingKeyCoversEntityKey } from '../../src/tools/analysis/entityXmlRules.js';

const entity = (childBody: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentEquipmentEntity</Name>
	<ViewMetadata>
		<Name>Metadata</Name>
		<DataSources>
			<AxQuerySimpleRootDataSource>
				<Name>ContosoRentEquipmentTable</Name>
				<Table>ContosoRentEquipmentTable</Table>
				<DataSources>
					<AxQuerySimpleEmbeddedDataSource>
						<Name>ContosoRentEquipmentLine</Name>
						<Table>ContosoRentEquipmentLine</Table>
						<DataSources />
						<DerivedDataSources />
						${childBody}
					</AxQuerySimpleEmbeddedDataSource>
				</DataSources>
				<DerivedDataSources />
			</AxQuerySimpleRootDataSource>
		</DataSources>
	</ViewMetadata>
</AxDataEntityView>`;

const staging = (cols: string[], alt = 'Yes') => `<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentEquipmentStaging</Name>
	<Fields>
		<AxTableField><Name>DefinitionGroup</Name></AxTableField>
		<AxTableField><Name>ExecutionId</Name></AxTableField>
		<AxTableField><Name>EquipmentId</Name></AxTableField>
	</Fields>
	<Indexes>
		<AxTableIndex>
			<Name>StagingIdx</Name>
			<AlternateKey>${alt}</AlternateKey>
			<Fields>
${cols.map(c => `				<AxTableIndexField><DataField>${c}</DataField></AxTableIndexField>`).join('\n')}
			</Fields>
		</AxTableIndex>
	</Indexes>
</AxTable>`;

const rule = (xml: string, type: 'xml-any' | 'xml-table', id: string) =>
  runRules(xml, type).filter(v => v.rule === id);

describe('ENT001 entity child data source without relations (#1285)', () => {
  it('warns on UseRelations=Yes with empty Relations', () => {
    const v = rule(entity('<JoinMode>OuterJoin</JoinMode><UseRelations>Yes</UseRelations><Relations />'), 'xml-any', 'ENT001');
    expect(v).toHaveLength(1);
    expect(v[0].severity).toBe('warning');
    expect(v[0].excerpt).toContain('ContosoRentEquipmentLine');
  });

  it('warns when Relations element is absent', () => {
    expect(rule(entity('<UseRelations>Yes</UseRelations>'), 'xml-any', 'ENT001')).toHaveLength(1);
  });

  it('is quiet with an explicit relation', () => {
    const rel = '<UseRelations>Yes</UseRelations><Relations><AxQuerySimpleDataSourceRelation>' +
      '<Field>EquipmentId</Field><JoinDataSource>ContosoRentEquipmentTable</JoinDataSource>' +
      '<RelatedField>EquipmentId</RelatedField></AxQuerySimpleDataSourceRelation></Relations>';
    expect(rule(entity(rel), 'xml-any', 'ENT001')).toHaveLength(0);
  });

  it('is quiet without UseRelations', () => {
    expect(rule(entity('<Relations />'), 'xml-any', 'ENT001')).toHaveLength(0);
  });

  it('never fires on the root data source', () => {
    const xml = entity('').replace('<DataSources />\n\t\t\t\t<DerivedDataSources />\n\t\t\t</AxQuerySimpleRootDataSource>',
      '<UseRelations>Yes</UseRelations></AxQuerySimpleRootDataSource>');
    expect(rule(xml, 'xml-any', 'ENT001')).toHaveLength(0);
  });
});

describe('XML011 staging alternate key (#1285)', () => {
  it('warns when the alternate key has ExecutionId but no DefinitionGroup', () => {
    const v = rule(staging(['ExecutionId']), 'xml-table', 'XML011');
    expect(v).toHaveLength(1);
    expect(v[0].severity).toBe('warning');
  });

  it('stays quiet on (DefinitionGroup, ExecutionId): shipped single-row parameter entities use it', () => {
    expect(rule(staging(['DefinitionGroup', 'ExecutionId']), 'xml-table', 'XML011')).toHaveLength(0);
  });

  it('is quiet for DefinitionGroup, ExecutionId and a key field', () => {
    expect(rule(staging(['DefinitionGroup', 'ExecutionId', 'EquipmentId']), 'xml-table', 'XML011')).toHaveLength(0);
  });

  it('ignores non-alternate-key indexes and non-staging tables', () => {
    expect(rule(staging(['ExecutionId'], 'No'), 'xml-table', 'XML011')).toHaveLength(0);
    const plain = staging(['ExecutionId']).replace('<Name>ExecutionId</Name>', '<Name>Other</Name>');
    expect(rule(plain, 'xml-table', 'XML011')).toHaveLength(0);
  });
});

const declared = (body: string, decl = '<SourceCode><Declaration><![CDATA[\npublic class ContosoRentEquipmentEntity extends common\n{\n}\n]]></Declaration></SourceCode>') =>
  `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentEquipmentEntity</Name>
	${decl}
	${body}
</AxDataEntityView>`;

describe('ENT002 data entity without a declaration', () => {
  it('errors when <SourceCode> is missing', () => {
    const v = rule(declared('', ''), 'xml-any', 'ENT002');
    expect(v).toHaveLength(1);
    expect(v[0].severity).toBe('error');
    expect(v[0].fix).toContain('public class ContosoRentEquipmentEntity extends common');
  });

  it('errors on an empty <Declaration>', () => {
    const v = rule(declared('', '<SourceCode><Declaration><![CDATA[]]></Declaration><Methods /></SourceCode>'), 'xml-any', 'ENT002');
    expect(v).toHaveLength(1);
    expect(v[0].excerpt).toContain('empty <Declaration>');
  });

  it('is quiet with a class declaration, and on tables', () => {
    expect(rule(declared(''), 'xml-any', 'ENT002')).toHaveLength(0);
    expect(rule(staging(['DefinitionGroup', 'ExecutionId']), 'xml-table', 'ENT002')).toHaveLength(0);
  });
});

const keyedEntity = (keyFields: string[]) => declared(`<DataManagementEnabled>Yes</DataManagementEnabled>
	<DataManagementStagingTable>ContosoRentEquipmentStaging</DataManagementStagingTable>
	<PrimaryKey>EntityKey</PrimaryKey>
	<Keys>
		<AxDataEntityViewKey>
			<Name>EntityKey</Name>
			<Fields>
${keyFields.map(f => `				<AxDataEntityViewKeyField><DataField>${f}</DataField></AxDataEntityViewKeyField>`).join('\n')}
			</Fields>
		</AxDataEntityViewKey>
	</Keys>`);

describe('XML012 staging alternate key without the entity key', () => {
  const run = async (entityXml: string, stagingXml: string | undefined) => {
    const res = await validateXppTool(
      { code: entityXml, codeType: 'xml-any' },
      { readTableXml: name => (name === 'ContosoRentEquipmentStaging' ? stagingXml : undefined) },
    );
    return res.content[0].text as string;
  };

  it('checks the pure rule: key fields missing from every alternate key', () => {
    const v = checkStagingKeyCoversEntityKey(keyedEntity(['EquipmentId']), staging(['DefinitionGroup', 'ExecutionId']));
    expect(v).toHaveLength(1);
    expect(v[0].rule).toBe('XML012');
    expect(v[0].severity).toBe('warning');
    expect(v[0].excerpt).toContain('lacks entity key field(s) EquipmentId');
  });

  it('is quiet when an alternate key holds every entity key field (any case)', () => {
    expect(checkStagingKeyCoversEntityKey(keyedEntity(['equipmentid']),
      staging(['DefinitionGroup', 'ExecutionId', 'EquipmentId']))).toHaveLength(0);
  });

  it('ignores DataAreaId, RecId and Partition in the entity key', () => {
    expect(checkStagingKeyCoversEntityKey(keyedEntity(['DataAreaId']),
      staging(['DefinitionGroup', 'ExecutionId']))).toHaveLength(0);
  });

  it('leaves parameters entities alone: they stage one row per execution', () => {
    const params = keyedEntity(['Key']).replace('<PrimaryKey>', '<EntityCategory>Parameters</EntityCategory>\n\t<PrimaryKey>');
    expect(checkStagingKeyCoversEntityKey(params, staging(['DefinitionGroup', 'ExecutionId']))).toHaveLength(0);
  });

  it('is quiet without entity keys or staging alternate keys', () => {
    expect(checkStagingKeyCoversEntityKey(keyedEntity([]), staging(['DefinitionGroup', 'ExecutionId']))).toHaveLength(0);
    expect(checkStagingKeyCoversEntityKey(keyedEntity(['EquipmentId']), staging(['DefinitionGroup'], 'No'))).toHaveLength(0);
  });

  it('runs in validate_code, reading the staging table by name', async () => {
    expect(await run(keyedEntity(['EquipmentId']), staging(['DefinitionGroup', 'ExecutionId']))).toContain('[XML012]');
    expect(await run(keyedEntity(['EquipmentId']), staging(['DefinitionGroup', 'ExecutionId', 'EquipmentId']))).not.toContain('XML012');
  });

  it('says nothing when the staging table cannot be read', async () => {
    expect(await run(keyedEntity(['EquipmentId']), undefined)).not.toContain('XML012');
  });
});
