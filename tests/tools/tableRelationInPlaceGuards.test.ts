/**
 * Guards around the in-place edits of existing relations, field groups and indexes: a different
 * definition is refused (not silently ignored), empty tags are not a retag, and the XML helpers keep
 * line endings and handle relations without constraints.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { relationDefinitionMismatch, setRelationValidate } from '../../src/tools/xml/tableBpDefaults';
import { existingIndexMatch } from '../../src/tools/write/ops/table/indexes';
import { directXmlEditExistingRelation } from '../../src/tools/write/directXmlWriters';
import { existingElementTagsOnlyResult } from '../../src/tools/write/tagsApply';

const RELATION = [
  '\t\t<AxTableRelation>',
  '\t\t\t<Name>ContosoCust</Name>',
  '\t\t\t<RelatedTable>CustTable</RelatedTable>',
  '\t\t\t<Constraints>',
  '\t\t\t\t<AxTableRelationConstraint xmlns=""',
  '\t\t\t\t\ti:type="AxTableRelationConstraintField">',
  '\t\t\t\t\t<Name>CustAccount</Name>',
  '\t\t\t\t\t<Field>CustAccount</Field>',
  '\t\t\t\t\t<RelatedField>AccountNum</RelatedField>',
  '\t\t\t\t</AxTableRelationConstraint>',
  '\t\t\t</Constraints>',
  '\t\t</AxTableRelation>',
].join('\n');

const table = (rel: string, groups = '\t<FieldGroups />', root = 'AxTable') => [
  '<?xml version="1.0" encoding="utf-8"?>',
  `<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance">`,
  '\t<Name>ContosoRentTable</Name>',
  groups,
  '\t<Relations>',
  rel,
  '\t</Relations>',
  `</${root}>`,
  '',
].join('\n');

describe('setRelationValidate shapes', () => {
  it('keeps CRLF line endings', () => {
    const xml = table(RELATION).replace(/\n/g, '\r\n');
    const r = setRelationValidate(xml, 'ContosoCust', false) as { ok: true; xml: string };
    expect(r.xml).toContain('\t\t\t<Validate>No</Validate>\r\n\t\t\t<Constraints>');
    expect(r.xml.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });

  it('puts Validate before the closing tag of a relation without Constraints', () => {
    const rel = ['\t\t<AxTableRelation>', '\t\t\t<Name>ContosoCust</Name>', '\t\t\t<RelatedTable>CustTable</RelatedTable>', '\t\t</AxTableRelation>'].join('\n');
    const r = setRelationValidate(table(rel), 'ContosoCust', true) as { ok: true; xml: string };
    expect(r.xml).toContain('\t\t\t<RelatedTable>CustTable</RelatedTable>\n\t\t\t<Validate>Yes</Validate>\n\t\t</AxTableRelation>');
  });

  it('works on a table extension', () => {
    expect(setRelationValidate(table(RELATION, '\t<FieldGroups />', 'AxTableExtension'), 'ContosoCust', true))
      .toMatchObject({ ok: true, changed: true });
  });
});

describe('a different definition is refused, not silently ignored', () => {
  const xml = table(RELATION);

  it('compares relatedTable and constraints only when they are sent', () => {
    const same = [{ field: 'CustAccount', relatedField: 'AccountNum' }];
    expect(relationDefinitionMismatch(xml, 'ContosoCust', {})).toBeNull();
    expect(relationDefinitionMismatch(xml, 'ContosoCust', { relatedTable: 'custtable', constraints: same })).toBeNull();
    expect(relationDefinitionMismatch(xml, 'ContosoCust', { relatedTable: 'VendTable' })).toContain('CustTable');
    expect(relationDefinitionMismatch(xml, 'ContosoCust', { constraints: [{ field: 'A', relatedField: 'B' }] })).toContain('constraints');
  });

  it('writes nothing and says why', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-mismatch-'));
    try {
      const file = path.join(dir, 'T.xml');
      fs.writeFileSync(file, xml);
      const r = await directXmlEditExistingRelation(file, 'T', 'ContosoCust', { validate: false, want: { relatedTable: 'VendTable' } });
      expect(r).toMatchObject({ success: false });
      expect(r?.message).toContain('different definition');
      expect(fs.readFileSync(file, 'utf-8')).toBe(xml);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('empty tags are not a retag', () => {
  it('existingElementTagsOnlyResult leaves tags="" to the normal path', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fg-empty-'));
    try {
      const file = path.join(dir, 'T.xml');
      const groups = '\t<FieldGroups>\n\t\t<AxTableFieldGroup>\n\t\t\t<Name>Overview</Name>\n\t\t\t<Fields />\n\t\t</AxTableFieldGroup>\n\t</FieldGroups>';
      fs.writeFileSync(file, table(RELATION, groups));
      expect(await existingElementTagsOnlyResult(file, 'field-group', 'Overview', { tags: '' }, [])).toBeUndefined();
      expect(await existingElementTagsOnlyResult(file, 'field-group', 'Overview', { tags: 'C-1' }, [])).toMatchObject({ success: true });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('existingIndexMatch', () => {
  const idx = (extra = '') => [
    '\t<Indexes>',
    '\t\t<AxTableIndex>',
    '\t\t\t<Name>ContosoIdx</Name>',
    extra,
    '\t\t\t<Fields>',
    '\t\t\t\t<AxTableIndexField><DataField>A</DataField></AxTableIndexField>',
    '\t\t\t\t<AxTableIndexField><DataField>B</DataField></AxTableIndexField>',
    '\t\t\t</Fields>',
    '\t\t</AxTableIndex>',
    '\t</Indexes>',
  ].filter(l => l !== '').join('\n');

  it('same / different / absent', () => {
    expect(existingIndexMatch(idx(), 'contosoidx', ['a', 'B'], undefined, undefined)).toBe('same');
    expect(existingIndexMatch(idx(), 'ContosoIdx', ['B', 'A'], undefined, undefined)).toBe('different');
    expect(existingIndexMatch(idx(), 'ContosoIdx', ['A'], undefined, undefined)).toBe('different');
    expect(existingIndexMatch(idx(), 'Other', ['A', 'B'], undefined, undefined)).toBe('absent');
  });

  it('compares the flags only when sent, with No as the default', () => {
    expect(existingIndexMatch(idx(), 'ContosoIdx', ['A', 'B'], false, false)).toBe('same');
    expect(existingIndexMatch(idx(), 'ContosoIdx', ['A', 'B'], true, undefined)).toBe('different');
    const unique = idx('\t\t\t<AlternateKey>Yes</AlternateKey>');
    expect(existingIndexMatch(unique, 'ContosoIdx', ['A', 'B'], undefined, true)).toBe('same');
    expect(existingIndexMatch(unique, 'ContosoIdx', ['A', 'B'], undefined, false)).toBe('different');
  });
});
