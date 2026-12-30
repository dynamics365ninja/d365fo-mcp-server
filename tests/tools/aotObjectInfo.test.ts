import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const files: Record<string, string[]> = {};
vi.mock('../../src/utils/objectFileLookup.js', () => ({
  findAotFilesInAllPackages: async (folder: string, match: (f: string) => boolean) =>
    (files[folder] ?? []).filter(f => match(path.basename(f))),
}));

import { parseAxXml, renderAxXmlBody } from '../../src/tools/readers/aotXmlSummary.js';
import {
  tileInfoTool, kpiInfoTool, serviceGroupInfoTool, businessEventInfoTool, cueInfoTool, aggregateInfoTool, skillInfoTool,
  queryExtensionInfoTool, viewExtensionInfoTool, menuItemExtensionInfoTool,
  businessEventsAttributeArgs, contractMembers,
} from '../../src/tools/readers/aotObjectInfo.js';
import { workflowInfoTool } from '../../src/tools/readers/workflowProviders.js';
import { READER_DISPATCH, OBJECT_INFO_TYPES } from '../../src/tools/readers/objectInfoRegistry.js';

const HEADER = '<?xml version="1.0" encoding="utf-8"?>\n';
const FIXTURES: Record<string, string> = {
  'AxWorkflowTemplate/ContosoRentalTemplate.xml': `${HEADER}<AxWorkflowTemplate xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
\t<Name>ContosoRentalTemplate</Name>
\t<Category>ContosoRentalCategory</Category>
\t<Document>ContosoRentalDocument</Document>
\t<Label>@ContosoExt:RentalWorkflow</Label>
\t<LineItemWorkflows />
\t<SupportedElements>
\t\t<AxWorkflowElementReference xmlns="">
\t\t\t<Name>ApprovalContosoRental</Name>
\t\t\t<ElementName>ContosoRentalApproval</ElementName>
\t\t</AxWorkflowElementReference>
\t\t<AxWorkflowElementReference xmlns="">
\t\t\t<Name>TaskContosoRental</Name>
\t\t\t<ElementName>ContosoRentalTask</ElementName>
\t\t\t<Type>Task</Type>
\t\t</AxWorkflowElementReference>
\t</SupportedElements>
</AxWorkflowTemplate>`,
  'AxTile/ContosoRentalTile.xml': `${HEADER}<AxTile xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V1">
\t<Name>ContosoRentalTile</Name>
\t<MenuItemName>ContosoRentalListPage</MenuItemName>
</AxTile>`,
  'AxKPI/ContosoRentalKpi.xml': `${HEADER}<AxKPI xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentalKpi</Name>
\t<Measurement>ContosoRentalMeasure</Measurement>
\t<ScoringPattern>LessIsBetter</ScoringPattern>
\t<Goal>
\t\t<Value>10</Value>
\t\t<Ranges />
\t</Goal>
\t<Trends />
\t<Value>
\t\t<Measure>AvgDays</Measure>
\t\t<MeasureGroup>ContosoRentals</MeasureGroup>
\t</Value>
</AxKPI>`,
  'AxPartCueGroup/ContosoRentalCues.xml': `${HEADER}<AxPartCueGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentalCues</Name>
\t<Cues>
\t\t<AxPartCueReference>
\t\t\t<Name>ContosoLateCueRef</Name>
\t\t\t<Cue>ContosoLateCue</Cue>
\t\t</AxPartCueReference>
\t</Cues>
</AxPartCueGroup>`,
  'AxAggregateDimension/ContosoRentalDimension.xml': `${HEADER}<AxAggregateDimension xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns="Microsoft.Dynamics.AX.Metadata.V2">
\t<Name>ContosoRentalDimension</Name>
\t<Table>ContosoRentalTable</Table>
</AxAggregateDimension>`,
  'AxSkill/ContosoRentalSkill.xml': `${HEADER}<AxSkill xmlns="Microsoft.Dynamics.AX.Metadata.V1" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentalSkill</Name>
\t<FeatureClass>ContosoRentalFlight</FeatureClass>
</AxSkill>`,
  'AxServiceGroup/ContosoServices.xml': `${HEADER}<AxServiceGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoServices</Name>
\t<AutoDeploy>Yes</AutoDeploy>
\t<Services>
\t\t<AxServiceGroupService>
\t\t\t<Name>ContosoRentalService</Name>
\t\t\t<Service>ContosoRentalService</Service>
\t\t</AxServiceGroupService>
\t</Services>
</AxServiceGroup>`,
  'AxQuerySimpleExtension/CustTable.ContosoExt.xml': `${HEADER}<AxQuerySimpleExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CustTable.ContosoExt</Name>
\t<DataSources />
\t<Fields>
\t\t<AxQueryExtensionQueryDataSourceField>
\t\t\t<Parent>CustTable_1</Parent>
\t\t\t<QueryDataSourceField>
\t\t\t\t<Name>ContosoRentalId</Name>
\t\t\t\t<Field>ContosoRentalId</Field>
\t\t\t</QueryDataSourceField>
\t\t</AxQueryExtensionQueryDataSourceField>
\t</Fields>
\t<Ranges />
</AxQuerySimpleExtension>`,
  'AxViewExtension/DirPartyPostalAddressView.ContosoExt.xml': `${HEADER}<AxViewExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>DirPartyPostalAddressView.ContosoExt</Name>
\t<Fields>
\t\t<AxViewField xmlns=""
\t\t\ti:type="AxViewFieldBound">
\t\t\t<Name>ContosoIsRental</Name>
\t\t\t<DataField>ContosoIsRental</DataField>
\t\t\t<DataSource>LogisticsPostalAddressView</DataSource>
\t\t</AxViewField>
\t</Fields>
\t<Mappings />
</AxViewExtension>`,
  'AxMenuItemDisplayExtension/CustTable.ContosoExt.xml': `${HEADER}<AxMenuItemDisplayExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>CustTable.ContosoExt</Name>
\t<PropertyModifications>
\t\t<AxPropertyModification>
\t\t\t<Name>ConfigurationKey</Name>
\t\t\t<Value>ContosoRental</Value>
\t\t</AxPropertyModification>
\t</PropertyModifications>
</AxMenuItemDisplayExtension>`,
  'AxClass/ContosoRentalCreatedBusinessEvent.xml': `${HEADER}<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentalCreatedBusinessEvent</Name>
\t<SourceCode>
\t\t<Declaration><![CDATA[
[BusinessEvents(classStr(ContosoRentalCreatedBusinessEventContract), 'ContosoExt:RentalCreatedName', 'ContosoExt:RentalCreatedDescription', ModuleAxapta::Customer)]
public final class ContosoRentalCreatedBusinessEvent extends BusinessEventsBase
{
}
]]></Declaration>
\t\t<Methods>
\t\t\t<Method>
\t\t\t\t<Name>newFromRentalTable</Name>
\t\t\t\t<Source><![CDATA[    public static ContosoRentalCreatedBusinessEvent newFromRentalTable(ContosoRentalTable _t) { return null; }
]]></Source>
\t\t\t</Method>
\t\t\t<Method>
\t\t\t\t<Name>buildContract</Name>
\t\t\t\t<Source><![CDATA[    public BusinessEventsContract buildContract() { return null; }
]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t</SourceCode>
</AxClass>`,
  'AxClass/ContosoRentalCreatedBusinessEventContract.xml': `${HEADER}<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentalCreatedBusinessEventContract</Name>
\t<SourceCode>
\t\t<Declaration><![CDATA[
[DataContract]
public final class ContosoRentalCreatedBusinessEventContract extends BusinessEventsContract
{
}
]]></Declaration>
\t\t<Methods>
\t\t\t<Method>
\t\t\t\t<Name>parmRentalId</Name>
\t\t\t\t<Source><![CDATA[    [DataMember('RentalId'), BusinessEventsDataMember("@ContosoExt:RentalId")]
    public ContosoRentalId parmRentalId(ContosoRentalId _v = rentalId) { return rentalId; }
]]></Source>
\t\t\t</Method>
\t\t\t<Method>
\t\t\t\t<Name>parmAmount</Name>
\t\t\t\t<Source><![CDATA[    [BusinessEventsDataMember("@ContosoExt:Amount"), DataMember('Amount')]
    public AmountMST parmAmount(AmountMST _v = amount) { return amount; }
]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t</SourceCode>
</AxClass>`,
  'AxClass/ContosoRentalHelper.xml': `${HEADER}<AxClass xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>ContosoRentalHelper</Name>
\t<SourceCode>
\t\t<Declaration><![CDATA[
public final class ContosoRentalHelper
{
}
]]></Declaration>
\t</SourceCode>
</AxClass>`,
};

const LABELS: Record<string, string> = {
  '@ContosoExt:RentalWorkflow': 'Rental approval workflow',
  '@ContosoExt:RentalCreatedName': 'Rental created',
  '@ContosoExt:RentalId': 'Rental number',
};

// No database: every lookup falls back to the package folders (mocked above).
const context: any = {
  symbolIndex: {
    getReadDb: () => { throw new Error('no index'); },
    getLabelById: (ref: string) => (LABELS[ref] ? [{ language: 'en-US', text: LABELS[ref] }] : []),
  },
};
const call = (tool: any, name: string) =>
  tool({ params: { name: 'get_object_info', arguments: { name } } }, context) as Promise<{ content: Array<{ text: string }>; isError?: boolean }>;

let tmp: string;
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aot-object-info-'));
  for (const [rel, xml] of Object.entries(FIXTURES)) {
    const [folder, file] = rel.split('/');
    const dir = path.join(tmp, 'ContosoExt', 'ContosoExt', folder);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), xml);
    (files[folder] ??= []).push(path.join(dir, file));
  }
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('aotXmlSummary', () => {
  it('parses attributes, CDATA and self-closing elements', () => {
    const root = parseAxXml(FIXTURES['AxViewExtension/DirPartyPostalAddressView.ContosoExt.xml'])!;
    expect(root.tag).toBe('AxViewExtension');
    const field = root.children.find(c => c.tag === 'Fields')!.children[0];
    expect(field.attrs['i:type']).toBe('AxViewFieldBound');
    expect(root.children.find(c => c.tag === 'Mappings')!.children).toEqual([]);
  });

  it('renders properties, groups and collections, and leaves out empty elements', () => {
    const body = renderAxXmlBody(parseAxXml(FIXTURES['AxKPI/ContosoRentalKpi.xml'])!);
    expect(body).toContain('- Measurement: ContosoRentalMeasure');
    expect(body).toContain('## Goal\n- Value: 10');
    expect(body).toContain('## Value\n- Measure: AvgDays');
    expect(body).not.toContain('Trends');
    expect(body).not.toContain('Ranges');
  });
});

describe('get_object_info readers for kinds without a reader', () => {
  it('registers every new type', () => {
    for (const t of ['workflow', 'tile', 'kpi', 'service-group', 'business-event', 'query-extension', 'view-extension', 'menu-item-extension']) {
      expect(OBJECT_INFO_TYPES).toContain(t);
      expect(READER_DISPATCH[t]).toBeDefined();
    }
  });

  it('reads a workflow type by name, with its supported elements and the label text', async () => {
    const r = await call(workflowInfoTool, 'ContosoRentalTemplate');
    const t = r.content[0].text;
    expect(r.isError).toBeUndefined();
    expect(t).toContain('# Workflow type: `ContosoRentalTemplate`');
    expect(t).toContain('**Model:** ContosoExt');
    expect(t).toContain('- Category: ContosoRentalCategory');
    expect(t).toContain('- Label: @ContosoExt:RentalWorkflow ("Rental approval workflow")');
    expect(t).toContain('## SupportedElements (2)');
    expect(t).toContain('- `TaskContosoRental` — ElementName=ContosoRentalTask, Type=Task');
  });

  it('reads a tile, a KPI and a service group', async () => {
    expect((await call(tileInfoTool, 'contosorentaltile')).content[0].text).toContain('- MenuItemName: ContosoRentalListPage');
    expect((await call(kpiInfoTool, 'ContosoRentalKpi')).content[0].text).toContain('- ScoringPattern: LessIsBetter');
    const sg = (await call(serviceGroupInfoTool, 'ContosoServices')).content[0].text;
    expect(sg).toContain('## Services (1)');
    expect(sg).toContain('- `ContosoRentalService` — Service=ContosoRentalService');
  });

  it('answers not found for a missing object', async () => {
    const r = await call(tileInfoTool, 'ContosoNoSuchTile');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/not found/);
  });

  it('lists the extensions of a base object with only what each changes', async () => {
    const q = (await call(queryExtensionInfoTool, 'CustTable')).content[0].text;
    expect(q).toContain('# Extensions of `CustTable` (1)');
    expect(q).toContain('Parent=CustTable_1, QueryDataSourceField.Name=ContosoRentalId');
    expect(q).not.toContain('Ranges');

    const v = (await call(viewExtensionInfoTool, 'DirPartyPostalAddressView.ContosoExt')).content[0].text;
    expect(v).toContain('# View extension: `DirPartyPostalAddressView.ContosoExt`');
    expect(v).toContain('- `ContosoIsRental` [AxViewFieldBound] — DataField=ContosoIsRental');

    const m = (await call(menuItemExtensionInfoTool, 'CustTable')).content[0].text;
    expect(m).toContain('display menu item extension');
    expect(m).toContain('- `ConfigurationKey` — Value=ContosoRental');
  });

  it('reads a business event: attribute, labels, and the contract payload', async () => {
    const r = await call(businessEventInfoTool, 'ContosoRentalCreatedBusinessEvent');
    const t = r.content[0].text;
    expect(r.isError).toBeUndefined();
    expect(t).toContain('- Extends: BusinessEventsBase');
    expect(t).toContain('- Contract: `ContosoRentalCreatedBusinessEventContract`');
    expect(t).toContain('- Name: ContosoExt:RentalCreatedName ("Rental created")');
    expect(t).toContain('- Module: ModuleAxapta::Customer');
    expect(t).toContain('- buildContract: implemented');
    expect(t).toContain('- Created by: newFromRentalTable()');
    expect(t).toContain('## Payload: 2 data member(s)');
    expect(t).toContain('- `RentalId`: ContosoRentalId (parmRentalId) — @ContosoExt:RentalId ("Rental number")');
    expect(t).toContain('- `Amount`: AmountMST (parmAmount)');
  });

  it('refuses a class that is not a business event', async () => {
    const r = await call(businessEventInfoTool, 'ContosoRentalHelper');
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('is not a business event');
  });

  it('splits the attribute arguments at top-level commas only', () => {
    expect(businessEventsAttributeArgs("[BusinessEvents(classStr(A), 'F:N', literalStr(\"x, y\"), M::C)]"))
      .toEqual(['classStr(A)', "'F:N'", 'literalStr("x, y")', 'M::C']);
    expect(businessEventsAttributeArgs('public class X')).toBeNull();
    expect(contractMembers(parseAxXml(FIXTURES['AxClass/ContosoRentalHelper.xml'])!)).toEqual([]);
  });
});

describe('cues, aggregates and business skills', () => {
  it.each([
    ['cue group', cueInfoTool, 'ContosoRentalCues', /# Cue group: `ContosoRentalCues`[\s\S]*ContosoLateCue/],
    ['aggregate dimension', aggregateInfoTool, 'ContosoRentalDimension', /# Aggregate dimension: `ContosoRentalDimension`[\s\S]*ContosoRentalTable/],
    ['skill', skillInfoTool, 'ContosoRentalSkill', /# Business skill: `ContosoRentalSkill`[\s\S]*ContosoRentalFlight/],
  ])('reads a %s from its XML', async (_kind, tool, name, expected) => {
    const r = await call(tool, name);
    expect(r.isError).toBeFalsy();
    expect(r.content[0].text).toMatch(expected);
  });
});
