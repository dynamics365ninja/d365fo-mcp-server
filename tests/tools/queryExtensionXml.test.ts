/**
 * Query extensions (AxQuerySimpleExtension): the template create writes, and the joined
 * data source, field and range modify adds — in the shape of the shipped files
 * (CustOpenInvoicesListPage.PayPredExtension, smmActivities.Extension,
 * EcoResProductRelease.EngChg).
 */

import { describe, it, expect } from 'vitest';
import {
  addQueryExtensionDataSource, addQueryExtensionField, addQueryExtensionRange,
  queryDataSources, queryExtensionTemplate, queryExtensionBaseName,
} from '../../src/tools/xml/queryExtensionXml';

const BASE_QUERY = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxQuery xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns=""',
  '\ti:type="AxQuerySimple">',
  '\t<Name>CustTableListPage</Name>',
  '\t<SourceCode>',
  '\t\t<Methods>',
  '\t\t\t<Method>',
  '\t\t\t\t<Name>init</Name>',
  '\t\t\t\t<Source><![CDATA[',
  '    public void init() { if (a <b && c> d) { } }',
  ']]></Source>',
  '\t\t\t</Method>',
  '\t\t</Methods>',
  '\t</SourceCode>',
  '\t<DataSources>',
  '\t\t<AxQuerySimpleRootDataSource>',
  '\t\t\t<Name>CustTable</Name>',
  '\t\t\t<Table>CustTable</Table>',
  '\t\t\t<DataSources>',
  '\t\t\t\t<AxQuerySimpleEmbeddedDataSource>',
  '\t\t\t\t\t<Name>DirPartyTable</Name>',
  '\t\t\t\t\t<DynamicFields>Yes</DynamicFields>',
  '\t\t\t\t\t<Table>DirPartyTable</Table>',
  '\t\t\t\t\t<DataSources />',
  '\t\t\t\t\t<DerivedDataSources />',
  '\t\t\t\t\t<Fields />',
  '\t\t\t\t\t<Ranges />',
  '\t\t\t\t\t<UseRelations>Yes</UseRelations>',
  '\t\t\t\t\t<Relations />',
  '\t\t\t\t</AxQuerySimpleEmbeddedDataSource>',
  '\t\t\t</DataSources>',
  '\t\t\t<DerivedDataSources />',
  '\t\t\t<Fields>',
  '\t\t\t\t<AxQuerySimpleDataSourceField>',
  '\t\t\t\t\t<Name>AccountNum</Name>',
  '\t\t\t\t\t<Field>AccountNum</Field>',
  '\t\t\t\t</AxQuerySimpleDataSourceField>',
  '\t\t\t</Fields>',
  '\t\t\t<Ranges>',
  '\t\t\t\t<AxQuerySimpleDataSourceRange>',
  '\t\t\t\t\t<Name>Blocked</Name>',
  '\t\t\t\t\t<Field>Blocked</Field>',
  '\t\t\t\t</AxQuerySimpleDataSourceRange>',
  '\t\t\t</Ranges>',
  '\t\t</AxQuerySimpleRootDataSource>',
  '\t</DataSources>',
  '</AxQuery>',
].join('\n');

const base = queryDataSources(BASE_QUERY);
const EMPTY = queryExtensionTemplate('CustTableListPage.ContosoExtension');

function written(r: ReturnType<typeof addQueryExtensionField>): string {
  if (r.kind !== 'written') throw new Error(`expected a write, got ${r.kind}: ${r.message}`);
  return r.xml;
}

describe('queryExtensionTemplate', () => {
  it('writes the nine root children in the order Visual Studio writes them', () => {
    expect(EMPTY).toBe([
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxQuerySimpleExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>CustTableListPage.ContosoExtension</Name>',
      '\t<DataSources />',
      '\t<Fields />',
      '\t<OrderByFields />',
      '\t<PropertyModifications />',
      '\t<RangeModifications />',
      '\t<Ranges />',
      '\t<Relations />',
      '\t<RootDataSources />',
      '</AxQuerySimpleExtension>',
    ].join('\n'));
    expect(queryExtensionBaseName('CustTableListPage.ContosoExtension')).toBe('CustTableListPage');
  });
});

describe('queryDataSources', () => {
  it('reads every data source of the base query, past X++ that looks like markup', () => {
    expect(base.map(d => [d.name, d.table, d.root, d.dynamicFields])).toEqual([
      ['CustTable', 'CustTable', true, false],
      ['DirPartyTable', 'DirPartyTable', false, true],
    ]);
    expect(base[0].fields).toEqual(['AccountNum']);
    expect(base[0].ranges).toEqual(['Blocked']);
  });
});

describe('addQueryExtensionDataSource', () => {
  it('joins a data source to the base root by fields, in the shipped wrapper shape', () => {
    const xml = written(addQueryExtensionDataSource(EMPTY, {
      name: 'CustTransOpen', table: 'CustTransOpen', joinMode: 'OuterJoin',
      joinField: 'AccountNum', relatedField: 'AccountNum',
    }, base));
    expect(xml).toContain([
      '\t<DataSources>',
      '\t\t<AxQueryExtensionEmbeddedDataSource>',
      '\t\t\t<Parent>CustTable</Parent>',
      '\t\t\t<DataSource>',
      '\t\t\t\t<Name>CustTransOpen</Name>',
      '\t\t\t\t<DynamicFields>Yes</DynamicFields>',
      '\t\t\t\t<Table>CustTransOpen</Table>',
      '\t\t\t\t<DataSources />',
      '\t\t\t\t<DerivedDataSources />',
      '\t\t\t\t<Fields />',
      '\t\t\t\t<Ranges />',
      '\t\t\t\t<JoinMode>OuterJoin</JoinMode>',
      '\t\t\t\t<Relations>',
      '\t\t\t\t\t<AxQuerySimpleDataSourceRelation>',
      '\t\t\t\t\t\t<Name>RelationContosoExtension1</Name>',
      '\t\t\t\t\t\t<Field>AccountNum</Field>',
      '\t\t\t\t\t\t<JoinDataSource>CustTable</JoinDataSource>',
      '\t\t\t\t\t\t<RelatedField>AccountNum</RelatedField>',
      '\t\t\t\t\t</AxQuerySimpleDataSourceRelation>',
      '\t\t\t\t</Relations>',
      '\t\t\t</DataSource>',
      '\t\t</AxQueryExtensionEmbeddedDataSource>',
      '\t</DataSources>',
      '\t<Fields />',
    ].join('\n'));
    // Everything else stays as it was.
    expect(xml.replace(/\t<DataSources>[\s\S]*?\n\t<\/DataSources>/, '\t<DataSources />')).toBe(EMPTY);
  });

  it('writes UseRelations, or a relation by name, and numbers relations on', () => {
    let xml = written(addQueryExtensionDataSource(EMPTY, {
      name: 'CustTrans', table: 'CustTrans', parent: 'CustTable', useRelations: true,
    }, base));
    expect(xml).toContain('<Ranges />\n\t\t\t\t<UseRelations>Yes</UseRelations>\n\t\t\t\t<Relations />');
    expect(xml).not.toContain('<JoinMode>');

    xml = written(addQueryExtensionDataSource(xml, {
      name: 'SalesTable', table: 'SalesTable', relationName: 'CustTable', joinMode: 'existjoin',
    }, base));
    expect(xml).toContain('<JoinMode>ExistsJoin</JoinMode>');
    expect(xml).toContain(
      '<Name>RelationContosoExtension1</Name>\n\t\t\t\t\t\t<JoinDataSource>CustTable</JoinDataSource>\n' +
      '\t\t\t\t\t\t<JoinRelationName>CustTable</JoinRelationName>',
    );
    xml = written(addQueryExtensionDataSource(xml, {
      name: 'CustInvoiceJour', table: 'CustInvoiceJour', joinField: 'AccountNum', relatedField: 'InvoiceAccount',
    }, base));
    expect(xml).toContain('<Name>RelationContosoExtension2</Name>');
  });

  it('nests a data source under one the extension adds, inside its own DataSources', () => {
    let xml = written(addQueryExtensionDataSource(EMPTY, {
      name: 'SalesTable', table: 'SalesTable', joinField: 'AccountNum', relatedField: 'CustAccount',
    }, base));
    xml = written(addQueryExtensionDataSource(xml, {
      name: 'SalesLine', table: 'SalesLine', parent: 'SalesTable', joinField: 'SalesId', relatedField: 'SalesId',
    }, base));
    expect(xml.match(/<AxQueryExtensionEmbeddedDataSource>/g)).toHaveLength(1);
    expect(xml).toContain([
      '\t\t\t\t<DataSources>',
      '\t\t\t\t\t<AxQuerySimpleEmbeddedDataSource>',
      '\t\t\t\t\t\t<Name>SalesLine</Name>',
    ].join('\n'));
    expect(xml).toContain('<JoinDataSource>SalesTable</JoinDataSource>');
    // Again: already there.
    expect(addQueryExtensionDataSource(xml, {
      name: 'SalesLine', table: 'SalesLine', parent: 'SalesTable', joinField: 'SalesId', relatedField: 'SalesId',
    }, base).kind).toBe('present');
  });

  it('refuses a data source with no join, two joins, or half of one', () => {
    for (const spec of [
      { name: 'CustTrans', table: 'CustTrans' },
      { name: 'CustTrans', table: 'CustTrans', useRelations: true, relationName: 'CustTable' },
      { name: 'CustTrans', table: 'CustTrans', joinField: 'AccountNum' },
    ]) {
      expect(addQueryExtensionDataSource(EMPTY, spec, base).kind).toBe('refused');
    }
    expect((addQueryExtensionDataSource(EMPTY, { name: 'CustTrans', table: 'CustTrans' }, base) as any).message)
      .toMatch(/cross join/);
  });

  it('refuses an unknown parent, a name the base query has, and a field the index does not know', () => {
    const unknown = addQueryExtensionDataSource(EMPTY, { name: 'X', table: 'CustTrans', parent: 'Nope', useRelations: true }, base);
    expect(unknown.kind).toBe('refused');
    expect((unknown as any).message).toMatch(/base query: CustTable, DirPartyTable/);
    expect(addQueryExtensionDataSource(EMPTY, { name: 'DirPartyTable', table: 'DirPartyTable', useRelations: true }, base).kind)
      .toBe('refused');
    const hasField = (table: string, field: string) => !(table === 'CustTrans' && field === 'Nope');
    const r = addQueryExtensionDataSource(EMPTY, {
      name: 'CustTrans', table: 'CustTrans', joinField: 'AccountNum', relatedField: 'Nope',
    }, base, hasField);
    expect(r.kind).toBe('refused');
    expect((r as any).message).toMatch(/relatedField 'Nope' is not a field of 'CustTrans'/);
  });

  it('asks for joinSource when the base query has several roots or cannot be read', () => {
    const union = [...base, { ...base[0], name: 'VendTable', table: 'VendTable' }];
    expect((addQueryExtensionDataSource(EMPTY, { name: 'X', table: 'CustTrans', useRelations: true }, union) as any).message)
      .toMatch(/2 root data sources .*pass joinSource/);
    expect(addQueryExtensionDataSource(EMPTY, { name: 'X', table: 'CustTrans', useRelations: true }, null).kind).toBe('refused');
    // Unreadable base, named parent: written unchecked.
    expect(addQueryExtensionDataSource(EMPTY, { name: 'X', table: 'CustTrans', parent: 'CustTable', useRelations: true }, null).kind)
      .toBe('written');
  });

  it('refuses a file that is not a query extension', () => {
    expect(addQueryExtensionDataSource(BASE_QUERY, { name: 'X', table: 'CustTrans', useRelations: true }, base).kind).toBe('refused');
  });
});

describe('addQueryExtensionField', () => {
  it('adds a field to a base data source as a root entry with its Parent', () => {
    const xml = written(addQueryExtensionField(EMPTY, { dataSource: 'CustTable', fieldName: 'CustGroup' }, base));
    expect(xml).toContain([
      '\t<Fields>',
      '\t\t<AxQueryExtensionQueryDataSourceField>',
      '\t\t\t<Parent>CustTable</Parent>',
      '\t\t\t<QueryDataSourceField>',
      '\t\t\t\t<Name>CustGroup</Name>',
      '\t\t\t\t<Field>CustGroup</Field>',
      '\t\t\t</QueryDataSourceField>',
      '\t\t</AxQueryExtensionQueryDataSourceField>',
      '\t</Fields>',
      '\t<OrderByFields />',
    ].join('\n'));
    expect(addQueryExtensionField(xml, { dataSource: 'CustTable', fieldName: 'CustGroup' }, base).kind).toBe('present');
    const alias = addQueryExtensionField(xml, { dataSource: 'CustTable', fieldName: 'Currency', fieldAlias: 'CustGroup' }, base);
    expect(alias.kind).toBe('refused');
  });

  it('skips a field the base selects already, or a DynamicFields data source', () => {
    expect(addQueryExtensionField(EMPTY, { dataSource: 'CustTable', fieldName: 'AccountNum' }, base).kind).toBe('present');
    expect(addQueryExtensionField(EMPTY, { dataSource: 'DirPartyTable', fieldName: 'Name' }, base).kind).toBe('present');
  });

  it('adds a field to a data source the extension adds, inside its own Fields', () => {
    let xml = written(addQueryExtensionDataSource(EMPTY, {
      name: 'CustTrans', table: 'CustTrans', useRelations: true, dynamicFields: false,
    }, base));
    expect(xml).not.toContain('<DynamicFields>');
    xml = written(addQueryExtensionField(xml, { dataSource: 'CustTrans', fieldName: 'AmountCur' }, base));
    expect(xml).toContain([
      '\t\t\t\t<Fields>',
      '\t\t\t\t\t<AxQuerySimpleDataSourceField>',
      '\t\t\t\t\t\t<Name>AmountCur</Name>',
      '\t\t\t\t\t\t<Field>AmountCur</Field>',
      '\t\t\t\t\t</AxQuerySimpleDataSourceField>',
      '\t\t\t\t</Fields>',
    ].join('\n'));
    expect(xml).not.toContain('<AxQueryExtensionQueryDataSourceField>');
  });

  it('refuses an unknown data source and a field the index does not know', () => {
    expect(addQueryExtensionField(EMPTY, { dataSource: 'Nope', fieldName: 'X' }, base).kind).toBe('refused');
    expect(addQueryExtensionField(EMPTY, { dataSource: 'CustTable', fieldName: 'Nope' }, base, () => false).kind).toBe('refused');
  });
});

describe('addQueryExtensionRange', () => {
  it('adds an open range to a base data source, and one with a value', () => {
    let xml = written(addQueryExtensionRange(EMPTY, { dataSource: 'CustTable', field: 'CustGroup' }, base));
    expect(xml).toContain([
      '\t<Ranges>',
      '\t\t<AxQueryExtensionQueryDataSourceRange>',
      '\t\t\t<Parent>CustTable</Parent>',
      '\t\t\t<QueryDataSourceRange>',
      '\t\t\t\t<Name>CustGroup</Name>',
      '\t\t\t\t<Field>CustGroup</Field>',
      '\t\t\t</QueryDataSourceRange>',
      '\t\t</AxQueryExtensionQueryDataSourceRange>',
      '\t</Ranges>',
      '\t<Relations />',
    ].join('\n'));
    xml = written(addQueryExtensionRange(xml, { dataSource: 'CustTable', field: 'Currency', name: 'CurrencyEUR', value: 'EUR & CHF' }, base));
    expect(xml).toContain('<Name>CurrencyEUR</Name>\n\t\t\t\t<Field>Currency</Field>\n\t\t\t\t<Value>EUR &amp; CHF</Value>');
    expect(addQueryExtensionRange(xml, { dataSource: 'CustTable', field: 'CustGroup' }, base).kind).toBe('present');
  });

  it('refuses a range name the base data source has, and adds to an added data source in place', () => {
    expect(addQueryExtensionRange(EMPTY, { dataSource: 'CustTable', field: 'Blocked' }, base).kind).toBe('refused');
    let xml = written(addQueryExtensionDataSource(EMPTY, { name: 'CustTrans', table: 'CustTrans', useRelations: true }, base));
    xml = written(addQueryExtensionRange(xml, { dataSource: 'CustTrans', field: 'Closed', value: '""' }, base));
    expect(xml).toContain([
      '\t\t\t\t<Ranges>',
      '\t\t\t\t\t<AxQuerySimpleDataSourceRange>',
      '\t\t\t\t\t\t<Name>Closed</Name>',
      '\t\t\t\t\t\t<Field>Closed</Field>',
      '\t\t\t\t\t\t<Value>""</Value>',
      '\t\t\t\t\t</AxQuerySimpleDataSourceRange>',
      '\t\t\t\t</Ranges>',
    ].join('\n'));
  });

  it('reads the older four-collection layout too', () => {
    const old = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxQuerySimpleExtension xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>CustTableListPage.Extension</Name>',
      '\t<DataSources />',
      '\t<Fields />',
      '\t<Ranges />',
      '</AxQuerySimpleExtension>',
    ].join('\n');
    expect(written(addQueryExtensionRange(old, { dataSource: 'CustTable', field: 'CustGroup' }, base)))
      .toContain('<Parent>CustTable</Parent>');
  });
});
