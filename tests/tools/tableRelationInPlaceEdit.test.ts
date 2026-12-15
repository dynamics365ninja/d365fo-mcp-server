/**
 * add-relation / add-field-group on an element the table already has: validate, onDelete and tags are
 * changed in place, in the element order shipped metadata uses, and nothing else in the element moves.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseRelationValidate, setRelationValidate } from '../../src/tools/xml/tableBpDefaults';
import { directXmlEditExistingRelation } from '../../src/tools/write/directXmlWriters';
import { applyOperationTags, existingElementTagsOnlyResult } from '../../src/tools/write/tagsApply';
import { readElementTags } from '../../src/tools/xml/tagsEdit';

const relation = (extra = '', validate = '') => [
  '\t\t<AxTableRelation>',
  '\t\t\t<Name>ContosoCust</Name>',
  '\t\t\t<Cardinality>ZeroMore</Cardinality>',
  '\t\t\t<OnDelete>Restricted</OnDelete>',
  '\t\t\t<RelatedTable>CustTable</RelatedTable>',
  '\t\t\t<RelatedTableCardinality>ExactlyOne</RelatedTableCardinality>',
  '\t\t\t<RelationshipType>Association</RelationshipType>',
  extra,
  validate,
  '\t\t\t<Constraints>',
  '\t\t\t\t<AxTableRelationConstraint xmlns=""',
  '\t\t\t\t\ti:type="AxTableRelationConstraintField">',
  '\t\t\t\t\t<Name>CustAccount</Name>',
  '\t\t\t\t\t<Field>CustAccount</Field>',
  '\t\t\t\t\t<RelatedField>AccountNum</RelatedField>',
  '\t\t\t\t</AxTableRelationConstraint>',
  '\t\t\t</Constraints>',
  '\t\t</AxTableRelation>',
].filter(l => l !== '').join('\n');

const table = (rel: string, groups = '\t<FieldGroups />') => [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">',
  '\t<Name>ContosoRentTable</Name>',
  groups,
  '\t<Relations>',
  rel,
  '\t</Relations>',
  '</AxTable>',
  '',
].join('\n');

const order = (xml: string) => [...xml.matchAll(/^\t\t\t<(\w+)[\s>/]/gm)].map(m => m[1]);
const FULL_ORDER = ['Name', 'Cardinality', 'OnDelete', 'RelatedTable', 'RelatedTableCardinality', 'RelationshipType', 'Tags', 'Validate', 'Constraints'];

describe('setRelationValidate', () => {
  it('parses booleans and Yes/No', () => {
    expect([parseRelationValidate(true), parseRelationValidate('No'), parseRelationValidate('yes'), parseRelationValidate('x')])
      .toEqual(['Yes', 'No', 'Yes', undefined]);
  });

  it('inserts Validate after Tags and before Constraints, leaving everything else byte-identical', () => {
    const xml = table(relation('\t\t\t<Tags>C-1</Tags>'));
    const r = setRelationValidate(xml, 'contosocust', false);
    expect(r).toMatchObject({ ok: true, changed: true, value: 'No' });
    const out = (r as { xml: string }).xml;
    expect(order(out)).toEqual(FULL_ORDER);
    expect(out.replace('\t\t\t<Validate>No</Validate>\n', '')).toBe(xml);
  });

  it('is a no-op when the value is already there, and replaces a different one', () => {
    const xml = table(relation('', '\t\t\t<Validate>No</Validate>'));
    expect(setRelationValidate(xml, 'ContosoCust', 'No')).toMatchObject({ ok: true, changed: false });
    const r = setRelationValidate(xml, 'ContosoCust', true) as { xml: string; previous?: string };
    expect(r.xml).toContain('<Validate>Yes</Validate>');
    expect(r.previous).toBe('No');
  });

  it('returns undefined for a relation that does not exist and refuses a bad value', () => {
    const xml = table(relation());
    expect(setRelationValidate(xml, 'Missing', true)).toBeUndefined();
    expect(setRelationValidate(xml, 'ContosoCust', 'maybe')).toMatchObject({ ok: false });
  });
});

describe('add-relation on an existing relation, in place', () => {
  let dir: string;
  let file: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-inplace-')); file = path.join(dir, 'ContosoRentTable.xml'); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('sets Validate only, and is idempotent', async () => {
    fs.writeFileSync(file, table(relation('\t\t\t<Tags>C-1</Tags>')));
    const first = await directXmlEditExistingRelation(file, 'ContosoRentTable', 'ContosoCust', { validate: false });
    expect(first).toMatchObject({ success: true });
    const after = fs.readFileSync(file, 'utf-8');
    expect(after).toContain('<Validate>No</Validate>');
    expect(after).toContain('<OnDelete>Restricted</OnDelete>');
    expect(after).toContain('<RelatedField>AccountNum</RelatedField>');
    const second = await directXmlEditExistingRelation(file, 'ContosoRentTable', 'ContosoCust', { validate: false });
    expect(second?.message).toContain('already No');
    expect(fs.readFileSync(file, 'utf-8')).toBe(after);
  });

  it('sets OnDelete and Validate in one call', async () => {
    fs.writeFileSync(file, table(relation()));
    await directXmlEditExistingRelation(file, 'ContosoRentTable', 'ContosoCust', { onDelete: 'Cascade', validate: true });
    const out = fs.readFileSync(file, 'utf-8');
    expect(out).toContain('<OnDelete>Cascade</OnDelete>');
    expect(order(out).slice(-2)).toEqual(['Validate', 'Constraints']);
  });

  it('retag keeps Validate, constraints and every other property', async () => {
    const original = table(relation('\t\t\t<Tags>JIRA-1</Tags>', '\t\t\t<Validate>No</Validate>'));
    fs.writeFileSync(file, original);
    const edit = await directXmlEditExistingRelation(file, 'ContosoRentTable', 'ContosoCust', {});
    expect(edit).toMatchObject({ success: true, tagsOnly: true });
    expect(fs.readFileSync(file, 'utf-8')).toBe(original);
    await applyOperationTags(file, 'add-relation', { relationName: 'ContosoCust', tags: 'C-7' });
    const out = fs.readFileSync(file, 'utf-8');
    expect(readElementTags(out, 'relation', 'ContosoCust')).toBe('C-7');
    expect(readElementTags(out, 'constraint', 'CustAccount', 'ContosoCust')).toBe('C-7');
    expect(out).toContain('<Validate>No</Validate>');
    expect(order(out)).toEqual(FULL_ORDER);
  });

  it('returns null when the relation does not exist, so the caller adds it', async () => {
    fs.writeFileSync(file, table(relation()));
    expect(await directXmlEditExistingRelation(file, 'ContosoRentTable', 'Other', { validate: true })).toBeNull();
    expect(await directXmlEditExistingRelation(file, 'ContosoRentTable', 'Other', {})).toBeNull();
  });
});

describe('add-field-group on an existing group, tags only', () => {
  let dir: string;
  let file: string;
  const groups = [
    '\t<FieldGroups>',
    '\t\t<AxTableFieldGroup>',
    '\t\t\t<Name>Overview</Name>',
    '\t\t\t<Tags>JIRA-1</Tags>',
    '\t\t\t<Label>@ContosoExt:Overview</Label>',
    '\t\t\t<Fields />',
    '\t\t</AxTableFieldGroup>',
    '\t</FieldGroups>',
  ].join('\n');
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-inplace-'));
    file = path.join(dir, 'ContosoRentTable.xml');
    fs.writeFileSync(file, table(relation(), groups));
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('retags the group and changes nothing else', async () => {
    const before = fs.readFileSync(file, 'utf-8');
    const r = await existingElementTagsOnlyResult(file, 'field-group', 'Overview', { tags: 'C-7' }, ['fieldGroupFields', 'fieldGroupLabel']);
    expect(r).toMatchObject({ success: true });
    await applyOperationTags(file, 'add-field-group', { fieldGroupName: 'Overview', tags: 'C-7' });
    expect(fs.readFileSync(file, 'utf-8').replace(/\r\n/g, '\n').trimEnd()).toBe(before.replace('JIRA-1', 'C-7').trimEnd());
  });

  it('does not take over when other properties are sent, the group is missing, or no tags are given', async () => {
    const others = ['fieldGroupFields', 'fieldGroupLabel'];
    expect(await existingElementTagsOnlyResult(file, 'field-group', 'Overview', { tags: 'C-7', fieldGroupLabel: 'x' }, others)).toBeUndefined();
    expect(await existingElementTagsOnlyResult(file, 'field-group', 'Missing', { tags: 'C-7' }, others)).toBeUndefined();
    expect(await existingElementTagsOnlyResult(file, 'field-group', 'Overview', {}, others)).toBeUndefined();
  });
});
