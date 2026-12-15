/**
 * insertTableRelation — on-disk XML fallback for add-relation on a table that has
 * not been compiled yet.
 *
 * Tests for the pure string transform in tableBpDefaults (no bridge, no filesystem).
 */

import { describe, it, expect } from 'vitest';
import { insertTableRelation } from '../../src/tools/xml/tableBpDefaults';

const field = (name: string) =>
  `\t\t<AxTableField xmlns="" i:type="AxTableFieldString">\n\t\t\t<Name>${name}</Name>\n\t\t</AxTableField>\n`;

const table = (fields: string[], relationsBlock: string) => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>ContosoStagingTable</Name>',
  '\t<Fields>',
  ...fields.map(field),
  '\t</Fields>',
  relationsBlock,
  '</AxTable>',
  '',
].join('\n');

const FIELDS = ['ContosoId', 'LineNum', 'ItemId'];

const spec = {
  name: 'ContosoEntity',
  relatedTable: 'ContosoEntityTable',
  constraints: [{ field: 'ContosoId', relatedField: 'ContosoId' }],
  cardinality: 'ZeroMore',
  relatedTableCardinality: 'ExactlyOne',
  relationshipType: 'Association',
};

describe('insertTableRelation', () => {
  it('replaces <Relations /> with the new relation in the correct element order', () => {
    const before = table(FIELDS, '\t<Relations />');
    const r = insertTableRelation(before, 'ContosoStagingTable', spec);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.xml).toContain('\t<Relations>\n');
    expect(r.xml).toContain('\t</Relations>');
    expect(r.xml).toContain('<Name>ContosoEntity</Name>');
    expect(r.xml).toContain('<Cardinality>ZeroMore</Cardinality>');
    expect(r.xml).toContain('<RelatedTable>ContosoEntityTable</RelatedTable>');
    expect(r.xml).toContain('<RelatedTableCardinality>ExactlyOne</RelatedTableCardinality>');
    expect(r.xml).toContain('<RelationshipType>Association</RelationshipType>');
    expect(r.xml).toContain('<Field>ContosoId</Field>');
    expect(r.xml).toContain('<RelatedField>ContosoId</RelatedField>');
    // The constraint field name must be used as the constraint Name too.
    const constraintBlock = r.xml.slice(r.xml.indexOf('<Constraints>'), r.xml.indexOf('</Constraints>') + 15);
    expect(constraintBlock).toContain('<Name>ContosoId</Name>');
  });

  it('appends to an existing <Relations> block', () => {
    const existing = [
      '\t<Relations>',
      '\t\t<AxTableRelation>',
      '\t\t\t<Name>OtherRelation</Name>',
      '\t\t\t<RelatedTable>OtherTable</RelatedTable>',
      '\t\t\t<Constraints>',
      '\t\t\t\t<AxTableRelationConstraint xmlns=""',
      '\t\t\t\t\ti:type="AxTableRelationConstraintField">',
      '\t\t\t\t\t<Name>LineNum</Name>',
      '\t\t\t\t\t<Field>LineNum</Field>',
      '\t\t\t\t\t<RelatedField>LineId</RelatedField>',
      '\t\t\t\t</AxTableRelationConstraint>',
      '\t\t\t</Constraints>',
      '\t\t</AxTableRelation>',
      '\t</Relations>',
    ].join('\n');
    const r = insertTableRelation(table(FIELDS, existing), 'ContosoStagingTable', spec);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.xml.indexOf('<Name>OtherRelation</Name>')).toBeLessThan(r.xml.indexOf('<Name>ContosoEntity</Name>'));
    // Both relations should be inside the <Relations> block.
    const relStart = r.xml.indexOf('\t<Relations>');
    const relEnd = r.xml.indexOf('\t</Relations>');
    expect(relStart).toBeGreaterThan(-1);
    expect(r.xml.indexOf('<Name>ContosoEntity</Name>')).toBeGreaterThan(relStart);
    expect(r.xml.indexOf('<Name>ContosoEntity</Name>')).toBeLessThan(relEnd);
  });

  it('writes multiple constraints', () => {
    const r = insertTableRelation(table(FIELDS, '\t<Relations />'), 'ContosoStagingTable', {
      name: 'ContosoMulti',
      relatedTable: 'ContosoEntity',
      constraints: [
        { field: 'ContosoId', relatedField: 'ContosoId' },
        { field: 'LineNum', relatedField: 'LineId' },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const constraintBlock = r.xml.slice(r.xml.indexOf('<Constraints>'), r.xml.indexOf('</Constraints>') + 15);
    expect(constraintBlock.match(/<Field>/g)?.length).toBe(2);
    expect(constraintBlock).toContain('<Field>ContosoId</Field>');
    expect(constraintBlock).toContain('<Field>LineNum</Field>');
  });

  it('defaults cardinality and relationship type when not given', () => {
    const r = insertTableRelation(table(FIELDS, '\t<Relations />'), 'ContosoStagingTable', {
      name: 'ContosoDefault',
      relatedTable: 'ContosoEntity',
      constraints: [{ field: 'ContosoId', relatedField: 'ContosoId' }],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.xml).toContain('<Cardinality>ZeroMore</Cardinality>');
    expect(r.xml).toContain('<RelatedTableCardinality>ExactlyOne</RelatedTableCardinality>');
    expect(r.xml).toContain('<RelationshipType>Association</RelationshipType>');
  });

  it('refuses a non-AxTable document', () => {
    const r = insertTableRelation(
      '<AxDataEntityView></AxDataEntityView>',
      'ContosoStagingTable',
      spec,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toContain('not an AxTable');
  });

  it('refuses when no constraints are given', () => {
    const r = insertTableRelation(table(FIELDS, '\t<Relations />'), 'ContosoStagingTable', {
      name: 'NoConstraints',
      relatedTable: 'ContosoEntity',
      constraints: [],
    });
    expect(r.ok).toBe(false);
  });

  it('refuses when the relation already exists', () => {
    const before = table(FIELDS, '\t<Relations />');
    const first = insertTableRelation(before, 'ContosoStagingTable', spec);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const second = insertTableRelation(first.xml, 'ContosoStagingTable', spec);
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.message).toContain('already exists');
  });

  it('refuses when a constraint field is not in <Fields>', () => {
    const r = insertTableRelation(table(FIELDS, '\t<Relations />'), 'ContosoStagingTable', {
      name: 'BadField',
      relatedTable: 'ContosoEntity',
      constraints: [{ field: 'NonExistentField', relatedField: 'ContosoId' }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toContain('NonExistentField');
    expect(r.message).toContain('not a field of');
  });

  it('refuses when the table has no <Relations> section', () => {
    const noRelations = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
      '\t<Name>ContosoStagingTable</Name>',
      '\t<Fields>',
      field('ContosoId'),
      '\t</Fields>',
      '</AxTable>',
      '',
    ].join('\n');
    const r = insertTableRelation(noRelations, 'ContosoStagingTable', spec);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message).toContain('no <Relations>');
  });

  it('is case-insensitive on field names (constraint field vs <Fields> entry)', () => {
    const r = insertTableRelation(table(FIELDS, '\t<Relations />'), 'ContosoStagingTable', {
      ...spec,
      constraints: [{ field: 'contosoid', relatedField: 'ContosoId' }],
    });
    expect(r.ok).toBe(true);
  });

  it('handles CRLF line endings (Windows D365FO files) and round-trips them', () => {
    const lf = table(FIELDS, '\t<Relations />');
    const crlf = lf.replace(/\n/g, '\r\n');
    const r = insertTableRelation(crlf, 'ContosoStagingTable', spec);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Output should still be CRLF (round-tripped)
    expect(r.xml).toContain('\r\n');
    // The relation element must be present
    expect(r.xml).toContain('<Name>ContosoEntity</Name>');
  });
});
