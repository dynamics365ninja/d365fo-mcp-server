import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  duplicatePublicNames, inventoryModel, readBusinessEvent, readEntity, readService, readServiceGroup, renderInventory,
  rootProperties, stagingProblems,
} from '../../src/tools/analysis/analyzeIntegration';

const entity = (name: string, o: {
  isPublic?: boolean; entityName?: string; collection?: string; dmf?: boolean; staging?: string;
  fields?: string[]; keyFields?: string[]; primaryKey?: string;
} = {}) => `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
\t<SourceCode>
\t\t<Methods>
\t\t\t<Method>
\t\t\t\t<Name>initValue</Name>
\t\t\t\t<Source><![CDATA[public void initValue() { <IsPublic>No</IsPublic> }]]></Source>
\t\t\t</Method>
\t\t</Methods>
\t</SourceCode>
${o.dmf ? '\t<DataManagementEnabled>Yes</DataManagementEnabled>\n' : ''}${o.staging ? `\t<DataManagementStagingTable>${o.staging}</DataManagementStagingTable>\n` : ''}\t<EntityCategory>Master</EntityCategory>
${o.isPublic ? '\t<IsPublic>Yes</IsPublic>\n' : ''}${o.primaryKey ? `\t<PrimaryKey>${o.primaryKey}</PrimaryKey>\n` : ''}${o.collection ? `\t<PublicCollectionName>${o.collection}</PublicCollectionName>\n` : ''}${o.entityName ? `\t<PublicEntityName>${o.entityName}</PublicEntityName>\n` : ''}\t<Fields>
${(o.fields ?? ['RentId', 'Description']).map(f => `\t\t<AxDataEntityViewField xmlns=""\n\t\t\ti:type="AxDataEntityViewMappedField">\n\t\t\t<Name>${f}</Name>\n\t\t\t<DataField>${f}</DataField>\n\t\t</AxDataEntityViewField>`).join('\n')}
\t</Fields>
\t<Keys>
${(o.keyFields ?? []).length ? `\t\t<AxDataEntityViewKey>\n\t\t\t<Name>EntityKey</Name>\n\t\t\t<Fields>\n${o.keyFields!.map(k => `\t\t\t\t<AxDataEntityViewKeyField>\n\t\t\t\t\t<DataField>${k}</DataField>\n\t\t\t\t</AxDataEntityViewKeyField>`).join('\n')}\n\t\t\t</Fields>\n\t\t</AxDataEntityViewKey>` : ''}
\t</Keys>
\t<ViewMetadata>
\t\t<Name>${name}</Name>
\t\t<DataSources>
\t\t\t<AxQuerySimpleRootDataSource>
\t\t\t\t<Name>ContosoRentTable</Name>
\t\t\t\t<Table>ContosoRentTable</Table>
\t\t\t</AxQuerySimpleRootDataSource>
\t\t</DataSources>
\t</ViewMetadata>
</AxDataEntityView>
`;

const staging = (name: string, fields: string[]) =>
  `<AxTable><Name>${name}</Name><Fields>${fields.map(f => `<AxTableField xmlns="" i:type="AxTableFieldString"><Name>${f}</Name></AxTableField>`).join('')}</Fields></AxTable>`;

const READY = { isPublic: true, entityName: 'ContosoRent', collection: 'ContosoRents', dmf: true, staging: 'ContosoRentStaging', keyFields: ['RentId'] };

describe('rootProperties', () => {
  it('reads the object properties, not those of fields, keys, methods or the view metadata', () => {
    const p = rootProperties(entity('ContosoRentEntity', READY));
    expect(p.get('Name')).toBe('ContosoRentEntity');
    expect(p.get('IsPublic')).toBe('Yes');
    expect(p.get('DataField')).toBeUndefined();
    expect(p.get('Table')).toBeUndefined();
  });
});

describe('readEntity', () => {
  it('passes a ready public, DMF-enabled entity', () => {
    const e = readEntity(entity('ContosoRentEntity', READY));
    expect(e).toMatchObject({ odata: true, dmf: true, stagingTable: 'ContosoRentStaging', keyFields: ['RentId'], category: 'Master' });
    expect(e.findings).toEqual([]);
  });

  it('names what a public entity lacks', () => {
    const e = readEntity(entity('ContosoRentEntity', { isPublic: true, entityName: 'ContosoRent' }));
    expect(e.findings).toEqual([
      '❌ OData: public, but no PublicCollectionName',
      '⚠️ OData: no entity key, so no single record can be addressed',
    ]);
  });

  it('flags a DMF entity with no staging table, a key field not in the entity and a wrong PrimaryKey', () => {
    const e = readEntity(entity('ContosoRentEntity', { dmf: true, keyFields: ['RentNum'], primaryKey: 'OtherKey' }));
    expect(e.findings).toEqual([
      '❌ DMF: enabled, but no DataManagementStagingTable',
      '❌ key field(s) not in the entity: RentNum',
      // A warning: two shipped Foundation entities have this and compile and run.
      '⚠️ PrimaryKey OtherKey names none of the entity\'s keys',
    ]);
  });

  it('warns about a DMF-only entity without a key, and accepts DataAreaId as a key field', () => {
    expect(readEntity(entity('E', { dmf: true, staging: 'S' })).findings)
      .toEqual(['⚠️ DMF: no entity key, so an import cannot match existing records']);
    expect(readEntity(entity('E', { ...READY, keyFields: ['DataAreaId', 'RecId', 'RentId'] })).findings).toEqual([]);
  });

  it('reads the entity fields, not the fields of its field groups', () => {
    const xml = entity('E', { ...READY, fields: ['Description'] })
      .replace('\t<Fields>', '\t<FieldGroups>\n\t\t<AxTableFieldGroup>\n\t\t\t<Name>AutoReport</Name>\n\t\t\t<Fields>\n' +
        '\t\t\t\t<AxTableFieldGroupField>\n\t\t\t\t\t<DataField>RentId</DataField>\n\t\t\t\t</AxTableFieldGroupField>\n' +
        '\t\t\t</Fields>\n\t\t</AxTableFieldGroup>\n\t</FieldGroups>\n\t<Fields>');
    expect(readEntity(xml).findings).toEqual(['❌ key field(s) not in the entity: RentId']);
  });
});

describe('staging, duplicates, services, business events', () => {
  it('names the DMF fields a staging table lacks', () => {
    expect(stagingProblems(staging('S', ['DefinitionGroup', 'ExecutionId', 'RentId']))).toEqual([]);
    expect(stagingProblems(staging('S', ['RentId']))).toEqual(['DefinitionGroup', 'ExecutionId']);
  });

  it('finds two public entities sharing an OData name', () => {
    const a = readEntity(entity('ContosoRentEntity', READY));
    const b = readEntity(entity('ContosoRentV2Entity', { ...READY, entityName: 'ContosoRentV2' }));
    expect([...duplicatePublicNames([a, b])]).toEqual([['ContosoRentEntity', 'contosorents'], ['ContosoRentV2Entity', 'contosorents']]);
  });

  it('reads a service, a service group and a business event class', () => {
    expect(readService('<AxService><Name>ContosoRentService</Name><Class>ContosoRentServiceClass</Class><Operations>' +
      '<AxServiceOperation><Name>getRent</Name><MethodName>getRent</MethodName></AxServiceOperation></Operations></AxService>'))
      .toEqual({ name: 'ContosoRentService', className: 'ContosoRentServiceClass', operations: ['getRent'], groups: [] });
    expect(readServiceGroup('<AxServiceGroup><Name>ContosoRentServices</Name><Services><AxServiceGroupService>' +
      '<Name>ContosoRentService</Name><Service>ContosoRentService</Service></AxServiceGroupService></Services></AxServiceGroup>'))
      .toEqual({ name: 'ContosoRentServices', services: ['ContosoRentService'] });
    const ev = (attr: string) => `<AxClass><Name>ContosoRentPostedEvent</Name><SourceCode><Declaration><![CDATA[${attr}
public final class ContosoRentPostedEvent extends BusinessEventsBase
{
}]]></Declaration></SourceCode></AxClass>`;
    expect(readBusinessEvent(ev("[BusinessEvents(classStr(ContosoRentPostedContract), 'ContosoRentPosted', 'ContosoRentPostedDesc', ModuleAxapta::SalesOrder)]")))
      .toEqual({ name: 'ContosoRentPostedEvent', attributed: true });
    expect(readBusinessEvent(ev(''))).toEqual({ name: 'ContosoRentPostedEvent', attributed: false });
    expect(readBusinessEvent(ev('').replace('public final class', 'internal abstract class'))).toBeNull();
    expect(readBusinessEvent('<AxClass><Name>X</Name><SourceCode><Declaration><![CDATA[class X {}]]></Declaration></SourceCode></AxClass>')).toBeNull();
  });
});

describe('inventoryModel over a model folder', () => {
  let dir: string;
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text, 'utf-8');
  };
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'integration-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('lists entities, services and events with their findings', async () => {
    write('AxDataEntityView/ContosoRentEntity.xml', entity('ContosoRentEntity', READY));
    write('AxTable/ContosoRentStaging.xml', staging('ContosoRentStaging', ['RentId']));
    write('AxDataEntityView/ContosoRentLineEntity.xml', entity('ContosoRentLineEntity', { dmf: true, staging: 'ContosoRentLineStaging', keyFields: ['RentId'] }));
    write('AxDataEntityView/ContosoRentLookupEntity.xml', entity('ContosoRentLookupEntity'));
    write('AxService/ContosoRentService.xml', '<AxService><Name>ContosoRentService</Name><Class>ContosoRentServiceClass</Class><Operations><AxServiceOperation><Name>getRent</Name></AxServiceOperation></Operations></AxService>');
    write('AxClass/ContosoRentPostedEvent.xml', '<AxClass><Name>ContosoRentPostedEvent</Name><SourceCode><Declaration><![CDATA[class ContosoRentPostedEvent extends BusinessEventsBase {}]]></Declaration></SourceCode></AxClass>');

    // A staging table of another model, found by the lookup.
    const inv = await inventoryModel('ContosoExt', dir, async n => n === 'ContosoRentLineStaging'
      ? staging(n, ['DefinitionGroup', 'ExecutionId']) : null);
    const text = renderInventory(inv);
    expect(text).toContain('3 data entities (1 OData, 2 DMF), 1 service(s), 1 business event(s).');
    expect(text).toContain('| ContosoRentEntity | ✅ /data/ContosoRents | ✅ ContosoRentStaging | RentId | Master | ❌ DMF: staging table ContosoRentStaging has no DefinitionGroup or ExecutionId field |');
    expect(text).toContain('| ContosoRentLineEntity | – | ✅ ContosoRentLineStaging | RentId | Master | ✅ |');
    expect(text).toContain('| ContosoRentLookupEntity | – | – | – | Master | internal only |');
    expect(text).toContain('| ContosoRentService | ContosoRentServiceClass | getRent | ⚠️ none of this model');
    expect(text).toContain('ContosoRentPostedEvent ⚠️ no [BusinessEvents(...)] attribute');
    expect(text).toContain('❌ 1 readiness error(s) above.');
  });

  it('says a missing staging table was not found, as a warning', async () => {
    write('AxDataEntityView/ContosoRentEntity.xml', entity('ContosoRentEntity', READY));
    const inv = await inventoryModel('ContosoExt', dir);
    expect(inv.entities[0].findings).toEqual(['⚠️ DMF: staging table ContosoRentStaging not found on disk']);
    expect(renderInventory(inv)).toContain('✅ No readiness error found.');
  });
});
