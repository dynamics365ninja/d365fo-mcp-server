import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { applyOperationTags } from '../../src/tools/write/tagsApply';
import {
  addDataEntityRelation, removeDataEntityRelation, entityFieldNames,
} from '../../src/tools/xml/dataEntityRelationEdit';
import { setElementTags } from '../../src/tools/xml/tagsEdit';

const FIELD = (n: string) =>
  `\t\t<AxDataEntityViewField xmlns=""\n\t\t\ti:type="AxDataEntityViewMappedField">\n\t\t\t<Name>${n}</Name>\n\t\t\t<DataField>${n}</DataField>\n\t\t\t<DataSource>Main</DataSource>\n\t\t</AxDataEntityViewField>\n`;

const entity = (name: string, fields: string[], relations: string) => `<?xml version="1.0" encoding="utf-8"?>
<AxDataEntityView xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
\t<Name>${name}</Name>
\t<Fields>
${fields.map(FIELD).join('')}\t</Fields>
\t<Keys />
\t<Mappings />
\t<Ranges />
${relations}
\t<StateMachines />
\t<ViewMetadata>
\t\t<Name>Metadata</Name>
\t</ViewMetadata>
</AxDataEntityView>
`;

const CHILD_FIELDS = ['ContosoOrderId', 'LineNumber', 'ItemId'];
const PARENT_FIELDS = ['ContosoOrderId', 'CustomerId'];

// Shape copied from a shipped child entity (a Composition to its parent).
const COMPOSITION = `\t<Relations>
\t\t<AxDataEntityViewRelation>
\t\t\t<Name>ContosoOrderHeader</Name>
\t\t\t<Cardinality>ZeroMore</Cardinality>
\t\t\t<RelatedDataEntity>ContosoOrderHeaderEntity</RelatedDataEntity>
\t\t\t<RelatedDataEntityCardinality>ExactlyOne</RelatedDataEntityCardinality>
\t\t\t<RelatedDataEntityRole>ContosoOrderHeader</RelatedDataEntityRole>
\t\t\t<RelationshipType>Composition</RelationshipType>
\t\t\t<Role>ContosoOrderLines</Role>
\t\t\t<UseDefaultRoleNames>No</UseDefaultRoleNames>
\t\t\t<Validate>No</Validate>
\t\t\t<Constraints>
\t\t\t\t<AxDataEntityViewRelationConstraint xmlns=""
\t\t\t\t\ti:type="AxDataEntityViewRelationConstraintField">
\t\t\t\t\t<Name>RelationConstraintField1</Name>
\t\t\t\t\t<Field>ContosoOrderId</Field>
\t\t\t\t\t<RelatedField>ContosoOrderId</RelatedField>
\t\t\t\t</AxDataEntityViewRelationConstraint>
\t\t\t</Constraints>
\t\t</AxDataEntityViewRelation>
\t</Relations>`;

const spec = {
  name: 'ContosoOrderHeader',
  relatedEntity: 'ContosoOrderHeaderEntity',
  constraints: [{ field: 'contosoorderid', relatedField: 'ContosoOrderId' }],
  relationshipType: 'Composition',
  role: 'ContosoOrderLines',
  validate: false,
};

describe('addDataEntityRelation', () => {
  it('replaces <Relations /> with a Composition in the shipped element order', () => {
    const before = entity('ContosoOrderLineEntity', CHILD_FIELDS, '\t<Relations />');
    const r = addDataEntityRelation(before, spec, PARENT_FIELDS);
    expect(r.ok).toBe(true);
    expect(r.xml).toBe(entity('ContosoOrderLineEntity', CHILD_FIELDS, COMPOSITION));
  });

  it('writes an Association as the ForeignKey-typed element with no roles unless asked', () => {
    const before = entity('ContosoOrderLineEntity', CHILD_FIELDS, '\t<Relations />');
    const r = addDataEntityRelation(before, {
      name: 'Customer', relatedEntity: 'ContosoCustomerEntity', relationshipType: 'ForeignKey',
      relatedCardinality: 'ZeroOne', constraints: [{ field: 'ItemId', relatedField: 'CustomerId' }],
    }, ['CustomerId']);
    expect(r.ok).toBe(true);
    expect(r.xml).toContain(
      '\t\t<AxDataEntityViewRelation xmlns=""\n\t\t\ti:type="AxDataEntityViewRelationForeignKey">\n' +
      '\t\t\t<Name>Customer</Name>\n\t\t\t<Cardinality>ZeroMore</Cardinality>\n' +
      '\t\t\t<RelatedDataEntity>ContosoCustomerEntity</RelatedDataEntity>\n' +
      '\t\t\t<RelatedDataEntityCardinality>ZeroOne</RelatedDataEntityCardinality>\n' +
      '\t\t\t<RelationshipType>Association</RelationshipType>\n\t\t\t<Constraints>');
    expect(r.xml).not.toContain('<Role>');
    expect(r.xml).not.toContain('<Validate>');
  });

  it('appends to existing relations, numbering the constraints', () => {
    const before = entity('ContosoOrderLineEntity', CHILD_FIELDS, COMPOSITION);
    const r = addDataEntityRelation(before, {
      name: 'Second', relatedEntity: 'ContosoOrderHeaderEntity',
      constraints: [{ field: 'ContosoOrderId', relatedField: 'ContosoOrderId' }, { field: 'ItemId', relatedField: 'CustomerId' }],
    }, PARENT_FIELDS);
    expect(r.ok).toBe(true);
    expect(r.xml!.indexOf('<Name>ContosoOrderHeader</Name>')).toBeLessThan(r.xml!.indexOf('<Name>Second</Name>'));
    expect(r.xml).toContain('</AxDataEntityViewRelation>\n\t\t<AxDataEntityViewRelation>');
    expect(r.xml).toContain('<Name>RelationConstraintField2</Name>');
    expect(r.xml!.indexOf('</Relations>')).toBeGreaterThan(r.xml!.indexOf('<Name>Second</Name>'));
  });

  it('defaults the role names when a role is set', () => {
    const r = addDataEntityRelation(entity('E', CHILD_FIELDS, '\t<Relations />'),
      { name: 'Hdr', relatedEntity: 'P', role: 'Lines', constraints: [{ field: 'ItemId', relatedField: 'CustomerId' }] }, ['CustomerId']);
    expect(r.xml).toContain('<RelatedDataEntityRole>Hdr</RelatedDataEntityRole>');
    expect(r.xml).toContain('<UseDefaultRoleNames>No</UseDefaultRoleNames>');
  });

  it('is idempotent for the same definition and refuses a different one under the same name', () => {
    const before = entity('ContosoOrderLineEntity', CHILD_FIELDS, COMPOSITION);
    const same = addDataEntityRelation(before, spec, PARENT_FIELDS);
    expect(same.ok).toBe(true);
    expect(same.xml).toBe(before);
    expect(same.message).toContain('already exists');
    const other = addDataEntityRelation(before, { ...spec, role: 'OtherRole' }, PARENT_FIELDS);
    expect(other.ok).toBe(false);
    expect(other.message).toContain('different definition');
    expect(addDataEntityRelation(before, { ...spec, name: 'contosoorderheader', role: 'x' }, PARENT_FIELDS).ok).toBe(false);
  });

  it('refuses unknown fields, a missing related entity, missing constraints and bad enums', () => {
    const before = entity('E', CHILD_FIELDS, '\t<Relations />');
    const bad = (s: object, related: string[] | null = PARENT_FIELDS) =>
      addDataEntityRelation(before, { ...spec, ...s }, related);
    expect(bad({ constraints: [{ field: 'Nope', relatedField: 'ContosoOrderId' }] }).message).toContain("'Nope' is not a field of this entity");
    expect(bad({ constraints: [{ field: 'ItemId', relatedField: 'Nope' }] }).message).toContain('is not a field of ContosoOrderHeaderEntity');
    expect(bad({}, null).message).toContain('was not found');
    expect(bad({ constraints: [] }).message).toContain('at least one constraint');
    expect(bad({ relationshipType: 'Nonsense' }).message).toContain('not one of');
    expect(bad({ cardinality: 'Many' }).message).toContain('not one of');
    expect(bad({ role: 'not valid' }).message).toContain('valid identifier');
    for (const m of [bad({ constraints: [] }), bad({}, null)]) expect(m.xml).toBeUndefined();
  });

  it('keeps a two-space indented file two-space indented', () => {
    const before = entity('E', CHILD_FIELDS, '\t<Relations />').replace(/\t/g, '  ');
    const r = addDataEntityRelation(before, spec, PARENT_FIELDS);
    expect(r.ok).toBe(true);
    expect(r.xml).toContain('\n    <AxDataEntityViewRelation>\n      <Name>ContosoOrderHeader</Name>');
    expect(r.xml).not.toContain('\t');
  });

  it('reads the entity field names', () => {
    expect(entityFieldNames(entity('E', CHILD_FIELDS, '\t<Relations />'))).toEqual(CHILD_FIELDS);
  });
});

describe('removeDataEntityRelation', () => {
  it('removes the only relation back to <Relations />', () => {
    const r = removeDataEntityRelation(entity('E', CHILD_FIELDS, COMPOSITION), 'ContosoOrderHeader');
    expect(r.ok).toBe(true);
    expect(r.xml).toBe(entity('E', CHILD_FIELDS, '\t<Relations />'));
  });

  it('removes one of several and leaves the other untouched', () => {
    const two = addDataEntityRelation(entity('E', CHILD_FIELDS, COMPOSITION), {
      name: 'Second', relatedEntity: 'P', constraints: [{ field: 'ItemId', relatedField: 'CustomerId' }],
    }, ['CustomerId']).xml!;
    const r = removeDataEntityRelation(two, 'second');
    expect(r.xml).toBe(entity('E', CHILD_FIELDS, COMPOSITION));
  });

  it('names the relations it has when the name is wrong', () => {
    const r = removeDataEntityRelation(entity('E', CHILD_FIELDS, COMPOSITION), 'Nope');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('have: ContosoOrderHeader');
    expect(removeDataEntityRelation(entity('E', CHILD_FIELDS, '\t<Relations />'), 'X').ok).toBe(false);
  });
});

describe('what the platform metadata cannot hold', () => {
  const empty = () => entity('ContosoOrderLineEntity', CHILD_FIELDS, '\t<Relations />');

  it.each(['ZeroMore', 'OneMore'])('refuses %s on the related end', value => {
    const r = addDataEntityRelation(empty(), { ...spec, relatedCardinality: value }, PARENT_FIELDS);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('ZeroOne, ExactlyOne');
  });

  it('refuses a related entity that is not a name', () => {
    const r = addDataEntityRelation(empty(), { ...spec, relatedEntity: '..\\ContosoOrderHeaderEntity' }, PARENT_FIELDS);
    expect(r.ok).toBe(false);
    expect(r.message).toContain('not an entity name');
  });
});

describe('Tags on an entity relation', () => {
  const tagged = () => {
    const base = entity('E', CHILD_FIELDS, COMPOSITION);
    const a = setElementTags(base, 'relation', 'ContosoOrderHeader', 'JIRA-1');
    const b = setElementTags(a.xml!, 'constraint', 'RelationConstraintField1', 'JIRA-1', 'replace', 'ContosoOrderHeader');
    return b.xml!;
  };

  it('go after Role and before UseDefaultRoleNames on the relation, and after Name on a constraint', () => {
    const xml = tagged();
    expect(xml).toContain('\t\t\t<Role>ContosoOrderLines</Role>\n\t\t\t<Tags>JIRA-1</Tags>\n\t\t\t<UseDefaultRoleNames>');
    expect(xml).toContain('<Name>RelationConstraintField1</Name>\n\t\t\t\t\t<Tags>JIRA-1</Tags>\n\t\t\t\t\t<Field>');
  });

  it('do not make a re-add differ: same definition stays a skipped no-op', () => {
    const xml = tagged();
    const r = addDataEntityRelation(xml, spec, PARENT_FIELDS);
    expect(r.ok).toBe(true);
    expect(r.skipped).toBe(true);
    expect(r.xml).toBe(xml);
  });

  it('are written by the add-* tag step on the relation and on each constraint it created', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'entity-rel-'));
    try {
      const file = join(dir, 'E.xml');
      const added = addDataEntityRelation(entity('E', CHILD_FIELDS, '\t<Relations />'), spec, PARENT_FIELDS);
      writeFileSync(file, added.xml!, 'utf-8');
      const note = await applyOperationTags(file, 'add-relation', { relationName: spec.name, tags: 'JIRA-1' });
      expect(note).toContain('Tags "JIRA-1" on relation ContosoOrderHeader');
      expect(readFileSync(file, 'utf-8').replace(/\r\n/g, '\n').trimEnd()).toBe(tagged().trimEnd());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('are removed together with the relation', () => {
    const r = removeDataEntityRelation(tagged(), 'ContosoOrderHeader');
    expect(r.xml).toBe(entity('E', CHILD_FIELDS, '\t<Relations />'));
  });
});
