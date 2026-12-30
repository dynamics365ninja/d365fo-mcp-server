/**
 * Tiles, KPIs, resources, form parts, composite entities and the workflow kinds: parsed,
 * indexed by the full build and by update_symbol_index, and found by search. The XML is
 * modelled on shipped Microsoft files, with Contoso names.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const mockTryBridgeSearch = vi.fn(async () => ({ content: [{ type: 'text', text: 'from the bridge' }] }) as any);
vi.mock('../../src/bridge/bridgeAdapter', async (orig) => ({
  ...(await orig<typeof import('../../src/bridge/bridgeAdapter')>()),
  tryBridgeSearch: (...args: any[]) => mockTryBridgeSearch.apply(null, args as any),
}));

import { XppSymbolIndex } from '../../src/metadata/symbolIndex';
import { SIMPLE_OBJECT_KINDS, parseSimpleObjectXml, simpleKindForFolder } from '../../src/metadata/simpleObjectKinds';
import { indexOneFile } from '../../src/tools/sdlc/updateSymbolIndex';
import { searchUnifiedTool } from '../../src/tools/analysis/searchUnified';
import { findBusinessEvents } from '../../src/tools/analysis/search';
import { EXTRACTED_AOT_DIRS } from '../../scripts/extract-metadata';

const XML: Record<string, string> = {
  AxTile: `<?xml version="1.0" encoding="utf-8"?>
<AxTile xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
	<Name>ContosoRentTile</Name>
	<Label>@ContosoExt:OpenRentals</Label>
	<MenuItemName>ContosoRentListPage</MenuItemName>
	<Type>Count</Type>
</AxTile>`,
  AxKPI: `<?xml version="1.0" encoding="utf-8"?>
<AxKPI xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentAvgDays</Name>
	<Label>@ContosoExt:AvgDays</Label>
	<Measurement>ContosoRentMeasure</Measurement>
	<Goal>
		<Value>10</Value>
		<Ranges />
	</Goal>
	<Value>
		<Measure>AvgDays</Measure>
		<MeasureGroup>ContosoRentClosed</MeasureGroup>
		<Ranges />
	</Value>
</AxKPI>`,
  AxResource: `<?xml version="1.0" encoding="utf-8"?>
<AxResource xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentLogo</Name>
	<FileName>ContosoRentLogo.png</FileName>
	<RelativeUriInModelStore>ContosoExt/AxResource/ResourceContent/Images/ContosoRentLogo.png</RelativeUriInModelStore>
</AxResource>`,
  AxFormPart: `<?xml version="1.0" encoding="utf-8"?>
<AxFormPart xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentPart</Name>
	<Caption>@ContosoExt:RentPart</Caption>
	<Form>ContosoRentPart</Form>
</AxFormPart>`,
  AxCompositeDataEntityView: `<?xml version="1.0" encoding="utf-8"?>
<AxCompositeDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentCompositeEntity</Name>
	<SourceCode>
		<Declaration><![CDATA[
[CompositeDataEntityView]
public class ContosoRentCompositeEntity
{
    // <Name>NotThis</Name>
}
]]></Declaration>
		<Methods />
	</SourceCode>
	<Label>@ContosoExt:RentComposite</Label>
	<RootDataEntities>
		<AxDataEntityViewReferenceRoot>
			<Name>ContosoRentHeaderEntity</Name>
			<DataEntity>ContosoRentHeaderEntity</DataEntity>
			<EmbeddedDataEntities>
				<AxDataEntityViewReferenceEmbedded>
					<Name>ContosoRentLineEntity</Name>
					<DataEntity>ContosoRentLineEntity</DataEntity>
				</AxDataEntityViewReferenceEmbedded>
			</EmbeddedDataEntities>
		</AxDataEntityViewReferenceRoot>
	</RootDataEntities>
</AxCompositeDataEntityView>`,
  AxWorkflowCategory: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowCategory xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentWFCategory</Name>
	<HelpText>@ContosoExt:CategoryHelp</HelpText>
	<Label>@ContosoExt:Category</Label>
	<Module>SalesOrder</Module>
</AxWorkflowCategory>`,
  AxWorkflowTemplate: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowTemplate xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentTemplate</Name>
	<Category>ContosoRentWFCategory</Category>
	<Document>ContosoRentWFDocument</Document>
	<Label>@ContosoExt:Template</Label>
	<SupportedElements>
		<AxWorkflowElementReference xmlns="">
			<Name>ApprovalContosoRentApproval</Name>
			<ElementName>ContosoRentApproval</ElementName>
		</AxWorkflowElementReference>
	</SupportedElements>
</AxWorkflowTemplate>`,
  AxWorkflowApproval: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowApproval xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentApproval</Name>
	<Document>ContosoRentWFDocument</Document>
	<Label>@ContosoExt:Approval</Label>
	<Approve>
		<Name xmlns="">Approve</Name>
		<ActionMenuItem xmlns="">ContosoRentApprove</ActionMenuItem>
	</Approve>
</AxWorkflowApproval>`,
  AxWorkflowTask: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowTask xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentTask</Name>
	<Document>ContosoRentWFDocument</Document>
	<Label>@ContosoExt:Task</Label>
	<WorkflowOutcomes>
		<AxWorkflowOutcome xmlns="">
			<Name>Complete</Name>
		</AxWorkflowOutcome>
	</WorkflowOutcomes>
</AxWorkflowTask>`,
  AxWorkflowAutomatedTask: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowAutomatedTask xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentAutoTask</Name>
	<Document>ContosoRentWFDocument</Document>
	<ExecutionEventHandler>ContosoRentAutoTaskHandler</ExecutionEventHandler>
	<Label>@ContosoExt:AutoTask</Label>
</AxWorkflowAutomatedTask>`,
  AxMenu: `<?xml version="1.0" encoding="utf-8"?>
<AxMenu xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentMenu</Name><Label>@ContosoExt:Order</Label><Elements><AxMenuElement xmlns="" i:type="AxMenuElementSubMenu"><Name>Setup</Name><Label>@ContosoExt:Setup</Label><Elements><AxMenuElement xmlns=""
		i:type="AxMenuElementMenuItem"><Name>ContosoRentParameters</Name></AxMenuElement><AxMenuElement xmlns="" i:type="AxMenuElementTile"><Name>ContosoRentTile</Name></AxMenuElement></Elements></AxMenuElement></Elements>
</AxMenu>`,
  AxWorkflowParticipantAssignmentProvider: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowParticipantAssignmentProvider xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name xmlns="">ContosoRentParticipantProvider</Name>
	<AssociationType xmlns="">Global</AssociationType>
	<Label xmlns="">@ContosoExt:Order</Label>
	<ProviderClass xmlns="">ContosoRentProvider</ProviderClass>
	<WorkflowTemplates xmlns="">
		<AxWorkflowTemplateReference>
			<Name>ContosoRentTemplate</Name>
		</AxWorkflowTemplateReference>
	</WorkflowTemplates>
</AxWorkflowParticipantAssignmentProvider>`,
  AxWorkflowHierarchyAssignmentProvider: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowHierarchyAssignmentProvider xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name xmlns="">ContosoRentHierarchyProvider</Name>
	<AssociationType xmlns="">Global</AssociationType>
	<Label xmlns="">@ContosoExt:Order</Label>
	<ProviderClass xmlns="">ContosoRentProvider</ProviderClass>
	<WorkflowTemplates xmlns="">
		<AxWorkflowTemplateReference>
			<Name>ContosoRentTemplate</Name>
		</AxWorkflowTemplateReference>
	</WorkflowTemplates>
</AxWorkflowHierarchyAssignmentProvider>`,
  AxWorkflowQueueAssignmentProvider: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowQueueAssignmentProvider xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name xmlns="">ContosoRentQueueProvider</Name>
	<AssociationType xmlns="">Global</AssociationType>
	<Label xmlns="">@ContosoExt:Order</Label>
	<ProviderClass xmlns="">ContosoRentProvider</ProviderClass>
	<WorkflowTemplates xmlns="">
		<AxWorkflowTemplateReference>
			<Name>ContosoRentTemplate</Name>
		</AxWorkflowTemplateReference>
	</WorkflowTemplates>
</AxWorkflowQueueAssignmentProvider>`,
  AxWorkflowDueDateCalculationProvider: `<?xml version="1.0" encoding="utf-8"?>
<AxWorkflowDueDateCalculationProvider xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name xmlns="">ContosoRentDueDateProvider</Name>
	<AssociationType xmlns="">Global</AssociationType>
	<Label xmlns="">@ContosoExt:Order</Label>
	<ProviderClass xmlns="">ContosoRentProvider</ProviderClass>
	<WorkflowTemplates xmlns="">
		<AxWorkflowTemplateReference>
			<Name>ContosoRentTemplate</Name>
		</AxWorkflowTemplateReference>
	</WorkflowTemplates>
</AxWorkflowDueDateCalculationProvider>`,
  AxPartCue: `<?xml version="1.0" encoding="utf-8"?>
<AxPartCue xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentCue</Name>
	<Label>@ContosoExt:OpenRentals</Label>
	<MenuItemName>ContosoRentListPage</MenuItemName>
	<CueMax>50</CueMax>
</AxPartCue>`,
  AxPartCueGroup: `<?xml version="1.0" encoding="utf-8"?>
<AxPartCueGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentCues</Name>
	<Label>@ContosoExt:Activities</Label>
	<Cues>
		<AxPartCueReference>
			<Name>ContosoRentCueRef</Name>
			<Cue>ContosoRentCue</Cue>
		</AxPartCueReference>
		<AxPartCueReference>
			<Name>ContosoLateCueRef</Name>
			<Cue>ContosoLateCue</Cue>
		</AxPartCueReference>
	</Cues>
</AxPartCueGroup>`,
  AxAggregateDimension: `<?xml version="1.0" encoding="utf-8"?>
<AxAggregateDimension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentDimension</Name>
	<Label>@ContosoExt:Rent</Label>
	<Table>ContosoRentTable</Table>
	<Attributes>
		<AxDimensionAttribute xmlns="">
			<Name>Rent</Name>
			<Label>@ContosoExt:Order</Label>
		</AxDimensionAttribute>
	</Attributes>
</AxAggregateDimension>`,
  AxAggregateMeasurement: `<?xml version="1.0" encoding="utf-8"?>
<AxAggregateMeasurement xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
	<Name>ContosoRentMeasure</Name>
	<MeasureGroups>
		<AxMeasureGroup xmlns="">
			<Name>ContosoRentClosed</Name>
			<Table>ContosoRentTable</Table>
		</AxMeasureGroup>
	</MeasureGroups>
</AxAggregateMeasurement>`,
  AxAggregateDataEntity: `<?xml version="1.0" encoding="utf-8"?>
<AxAggregateDataEntity xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentMeasureEntity</Name>
	<SourceCode>
		<Declaration><![CDATA[
public class ContosoRentMeasureEntity extends common
{
}
]]></Declaration>
	</SourceCode>
	<PublicEntityName>RentMeasure</PublicEntityName>
	<AggregateViewDataSource>
		<Name>DataSource</Name>
		<Measurement>ContosoRentMeasure</Measurement>
	</AggregateViewDataSource>
</AxAggregateDataEntity>`,
  AxSkill: `<?xml version="1.0" encoding="utf-8"?>
<AxSkill xmlns="Microsoft.Dynamics.AX.Metadata.V1" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoRentSkill</Name>
	<Instructions>ContosoExt\\ContosoExt\\AxSkill\\ContosoRentSkill\\SKILL.md</Instructions>
	<FeatureClass>ContosoRentFlight</FeatureClass>
</AxSkill>`,
};

const EXPECTED: Record<string, { name: string; label?: string; signature?: string }> = {
  AxTile: { name: 'ContosoRentTile', label: '@ContosoExt:OpenRentals', signature: 'menu item: ContosoRentListPage; type: Count' },
  AxKPI: { name: 'ContosoRentAvgDays', label: '@ContosoExt:AvgDays', signature: 'measurement: ContosoRentMeasure; measure group: ContosoRentClosed; measure: AvgDays' },
  AxPartCue: { name: 'ContosoRentCue', label: '@ContosoExt:OpenRentals', signature: 'menu item: ContosoRentListPage' },
  AxPartCueGroup: { name: 'ContosoRentCues', label: '@ContosoExt:Activities', signature: 'cues: ContosoRentCue, ContosoLateCue' },
  AxAggregateDimension: { name: 'ContosoRentDimension', label: '@ContosoExt:Rent', signature: 'table: ContosoRentTable' },
  AxAggregateMeasurement: { name: 'ContosoRentMeasure', signature: 'tables: ContosoRentTable' },
  AxAggregateDataEntity: { name: 'ContosoRentMeasureEntity', signature: 'measurement: ContosoRentMeasure; public name: RentMeasure' },
  AxSkill: { name: 'ContosoRentSkill', signature: 'instructions: ContosoExt\\ContosoExt\\AxSkill\\ContosoRentSkill\\SKILL.md; feature: ContosoRentFlight' },
  AxResource: { name: 'ContosoRentLogo', signature: 'file: ContosoRentLogo.png' },
  AxFormPart: { name: 'ContosoRentPart', label: '@ContosoExt:RentPart', signature: 'form: ContosoRentPart' },
  AxCompositeDataEntityView: { name: 'ContosoRentCompositeEntity', label: '@ContosoExt:RentComposite', signature: 'entities: ContosoRentHeaderEntity, ContosoRentLineEntity' },
  AxWorkflowCategory: { name: 'ContosoRentWFCategory', label: '@ContosoExt:Category', signature: 'module: SalesOrder' },
  AxWorkflowTemplate: { name: 'ContosoRentTemplate', label: '@ContosoExt:Template', signature: 'category: ContosoRentWFCategory; document: ContosoRentWFDocument' },
  AxWorkflowApproval: { name: 'ContosoRentApproval', label: '@ContosoExt:Approval', signature: 'document: ContosoRentWFDocument' },
  AxWorkflowTask: { name: 'ContosoRentTask', label: '@ContosoExt:Task', signature: 'document: ContosoRentWFDocument' },
  AxWorkflowAutomatedTask: { name: 'ContosoRentAutoTask', label: '@ContosoExt:AutoTask', signature: 'document: ContosoRentWFDocument' },
  AxMenu: { name: 'ContosoRentMenu', label: '@ContosoExt:Order', signature: 'submenus: 1; items: 2' },
  AxWorkflowParticipantAssignmentProvider: { name: 'ContosoRentParticipantProvider', label: '@ContosoExt:Order', signature: 'association: Global; class: ContosoRentProvider' },
  AxWorkflowHierarchyAssignmentProvider: { name: 'ContosoRentHierarchyProvider', label: '@ContosoExt:Order', signature: 'association: Global; class: ContosoRentProvider' },
  AxWorkflowQueueAssignmentProvider: { name: 'ContosoRentQueueProvider', label: '@ContosoExt:Order', signature: 'association: Global; class: ContosoRentProvider' },
  AxWorkflowDueDateCalculationProvider: { name: 'ContosoRentDueDateProvider', label: '@ContosoExt:Order', signature: 'association: Global; class: ContosoRentProvider' },
};

let tmp: string;
beforeEach(async () => { tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'simple-kinds-')); mockTryBridgeSearch.mockClear(); });
afterEach(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

describe('parseSimpleObjectXml', () => {
  it('reads a file whose comment holds the start of a CDATA section', () => {
    const xml = '<AxTile><!-- code goes into <![CDATA[ --><Name>ContosoRentTile</Name><Code><![CDATA[<Name>x</Name>]]></Code></AxTile>';
    expect(parseSimpleObjectXml(xml, simpleKindForFolder('AxTile')!)).toEqual({ name: 'ContosoRentTile' });
  });

  for (const kind of SIMPLE_OBJECT_KINDS) {
    it(`reads name, label and signature of an ${kind.folder}`, () => {
      expect(parseSimpleObjectXml(XML[kind.folder], kind)).toEqual(EXPECTED[kind.folder]);
    });
  }

  it('refuses a file whose root is another kind', () => {
    expect(parseSimpleObjectXml(XML.AxTile, simpleKindForFolder('AxKPI')!)).toBeNull();
  });

  it('every kind is extracted by the full build', () => {
    for (const kind of SIMPLE_OBJECT_KINDS) expect(EXTRACTED_AOT_DIRS).toContain(kind.folder);
  });
});

describe('indexing', () => {
  it('update_symbol_index stores the kind\'s own type, label and signature', async () => {
    const index = new XppSymbolIndex(':memory:', ':memory:');
    for (const kind of SIMPLE_OBJECT_KINDS) {
      const file = path.join(tmp, 'ContosoExt', 'ContosoExt', kind.folder, `${EXPECTED[kind.folder].name}.xml`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, XML[kind.folder]);
      const r = await indexOneFile(file, { symbolIndex: index } as any);
      expect(r.isError, r.text).toBe(false);
    }
    const rows = index.getReadDb().prepare('SELECT name, type, description, signature FROM symbols ORDER BY type').all() as any[];
    expect(rows.map(r => r.type).sort()).toEqual(SIMPLE_OBJECT_KINDS.map(k => k.type).sort());
    expect(rows.find(r => r.type === 'workflow-type')).toMatchObject({
      name: 'ContosoRentTemplate', description: '@ContosoExt:Template',
      signature: 'category: ContosoRentWFCategory; document: ContosoRentWFDocument',
    });
    index.close();
  });

  it('the full build indexes the extracted JSON of every kind', async () => {
    const extracted = path.join(tmp, 'extracted');
    for (const kind of SIMPLE_OBJECT_KINDS) {
      const dir = path.join(extracted, 'ContosoExt', kind.outDir);
      await fs.mkdir(dir, { recursive: true });
      const data = parseSimpleObjectXml(XML[kind.folder], kind)!;
      await fs.writeFile(path.join(dir, `${data.name}.json`), JSON.stringify({ ...data, type: kind.type, model: 'ContosoExt' }));
    }
    const index = new XppSymbolIndex(':memory:', ':memory:');
    await index.indexMetadataDirectory(extracted, 'ContosoExt');
    const tile = index.getReadDb().prepare("SELECT name, description, signature FROM symbols WHERE type = 'tile'").get() as any;
    expect(tile).toEqual({ name: 'ContosoRentTile', description: '@ContosoExt:OpenRentals', signature: 'menu item: ContosoRentListPage; type: Count' });
    expect((index.getReadDb().prepare('SELECT COUNT(*) AS n FROM symbols').get() as any).n).toBe(SIMPLE_OBJECT_KINDS.length);
    index.close();
  });
});

describe('search', () => {
  const run = async (index: XppSymbolIndex, args: Record<string, unknown>) =>
    ((await searchUnifiedTool({ method: 'tools/call', params: { name: 'search', arguments: args } } as any,
      { symbolIndex: index, bridge: { isReady: true, metadataAvailable: true } } as any)) as any).content[0].text as string;

  it('finds a tile by type from the index, never the bridge', async () => {
    const index = new XppSymbolIndex(':memory:', ':memory:');
    index.addSymbol({ name: 'ContosoRentTile', type: 'tile', filePath: 'x', model: 'ContosoExt', description: '@ContosoExt:OpenRentals' });
    index.addSymbol({ name: 'ContosoRentTable', type: 'table', filePath: 'y', model: 'ContosoExt' });
    index.rebuildFTS();
    const text = await run(index, { query: 'ContosoRent', types: ['tile'] });
    expect(text).toContain('ContosoRentTile');
    expect(text).not.toContain('ContosoRentTable');
    expect(mockTryBridgeSearch).not.toHaveBeenCalled();
    index.close();
  });

  it('finds business events: classes deriving from BusinessEventsBase at any depth', async () => {
    const index = new XppSymbolIndex(':memory:', ':memory:');
    const cls = (name: string, extendsClass?: string) =>
      index.addSymbol({ name, type: 'class', filePath: `${name}.xml`, model: 'ContosoExt', extendsClass } as any);
    cls('BusinessEventsBase');
    cls('ContosoRentBusinessEventBase', 'BusinessEventsBase');
    cls('ContosoRentPostedBusinessEvent', 'ContosoRentBusinessEventBase');
    cls('ContosoRentCreatedBusinessEvent', 'BusinessEventsBase');
    cls('ContosoRentHelper', 'RunBase');
    expect(findBusinessEvents(index, 'ContosoRent', 20).map(h => h.name)).toEqual([
      'ContosoRentBusinessEventBase', 'ContosoRentCreatedBusinessEvent', 'ContosoRentPostedBusinessEvent',
    ]);
    const text = await run(index, { query: 'posted', types: ['business-event'] });
    expect(text).toContain('ContosoRentPostedBusinessEvent (class) in ContosoExt, extends ContosoRentBusinessEventBase');
    expect(text).not.toContain('ContosoRentHelper');
    index.close();
  });
});
