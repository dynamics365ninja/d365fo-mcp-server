/**
 * add-query-field: Tags on the new entry (AxQuerySimpleDataSourceField has a Tags property, ordered
 * Name, Tags, DerivedTable, Field) and entries that select a column of a derived table.
 */
import { describe, it, expect } from 'vitest';
import { insertQueryDataSourceField } from '../../src/tools/write/directXmlWriters';

const query = (fields: string) =>
  '<?xml version="1.0" encoding="utf-8"?>\n<AxQuery xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n' +
  '\t<Name>ContosoRentQuery</Name>\n\t<DataSources>\n\t\t<AxQuerySimpleRootDataSource>\n' +
  '\t\t\t<Name>ContosoRentTable</Name>\n\t\t\t<Table>ContosoRentTable</Table>\n' +
  `\t\t\t<DataSources />\n\t\t\t<DerivedDataSources />\n${fields}\t\t</AxQuerySimpleRootDataSource>\n\t</DataSources>\n</AxQuery>\n`;

const entry = (name: string, ...children: string[]) =>
  `\t\t\t\t<AxQuerySimpleDataSourceField>\n\t\t\t\t\t<Name>${name}</Name>\n` +
  children.map(c => `\t\t\t\t\t${c}\n`).join('') + '\t\t\t\t</AxQuerySimpleDataSourceField>\n';

describe('add-query-field Tags', () => {
  it('writes <Tags> between Name and Field', () => {
    const r = insertQueryDataSourceField(query('\t\t\t<Fields>\n' + entry('RecId', '<Field>RecId</Field>') + '\t\t\t</Fields>\n'),
      { dataSource: 'ContosoRentTable', fieldName: 'ContosoRentDate', tags: 'ABC-1, ABC-2' });
    expect(r.ok && r.content).toContain(
      '<Name>ContosoRentDate</Name>\n\t\t\t\t\t<Tags>ABC-1, ABC-2</Tags>\n\t\t\t\t\t<Field>ContosoRentDate</Field>');
  });

  it('writes no <Tags> without tags', () => {
    const r = insertQueryDataSourceField(query('\t\t\t<Fields />\n'), { dataSource: 'ContosoRentTable', fieldName: 'ContosoRentDate' });
    expect(r.ok && r.content).not.toContain('<Tags>');
  });
});

describe('add-query-field and derived-table entries', () => {
  const withDerived = query('\t\t\t<Fields>\n' + entry('RecId', '<DerivedTable>ContosoRentChild</DerivedTable>', '<Field>RecId</Field>') + '\t\t\t</Fields>\n');

  it('a RecId selected from a derived table is not the base table RecId', () => {
    const r = insertQueryDataSourceField(withDerived, { dataSource: 'ContosoRentTable', fieldName: 'RecId' });
    expect(r.ok).toBe(false); // clashes on the entry name: the caller must pick an alias
    const aliased = insertQueryDataSourceField(withDerived, { dataSource: 'ContosoRentTable', fieldName: 'RecId', fieldAlias: 'BaseRecId' });
    expect(aliased.ok && aliased.changed).toBe(true);
  });

  it('a plain entry still makes the call idempotent', () => {
    const plain = query('\t\t\t<Fields>\n' + entry('RecId', '<Field>RecId</Field>') + '\t\t\t</Fields>\n');
    const r = insertQueryDataSourceField(plain, { dataSource: 'ContosoRentTable', fieldName: 'RecId' });
    expect(r.ok && r.changed).toBe(false);
  });
});
