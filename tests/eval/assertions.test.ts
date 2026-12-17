/**
 * The structural assertions are the only part of an eval verdict that can see a
 * silently dropped property, so they are tested in both directions.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  checkAssertions, findObjects, parseAotXml, parsePath, pathMatches, sandboxResidue, sourceOf,
} from '../../src/eval/assertions';
import type { EvalTask } from '../../src/eval/tasks';

const TABLE = `﻿<?xml version="1.0" encoding="utf-8"?>
<AxTable xmlns:i="http://www.w3.org/2001/XMLSchema-instance">
	<Name>ContosoEvalAsset</Name>
	<SourceCode>
		<Declaration><![CDATA[
public class ContosoEvalAsset extends common
{
}
]]></Declaration>
		<Methods>
			<Method>
				<Name>describe</Name>
				<Source><![CDATA[
public str describe()
{
    // return 'draft';
    return 'final';
}
]]></Source>
			</Method>
		</Methods>
	</SourceCode>
	<TitleField1>Name</TitleField1>
	<Fields>
		<AxTableField xmlns="" i:type="AxTableFieldString">
			<Name>AssetId</Name>
			<Mandatory>Yes</Mandatory>
		</AxTableField>
		<AxTableField xmlns="" i:type="AxTableFieldString">
			<Name>Name</Name>
		</AxTableField>
	</Fields>
	<Indexes />
</AxTable>
`;

describe('assertion paths', () => {
  const root = parseAotXml(TABLE);

  it.each([
    'TitleField1=Name',
    'Indexes',
    'Fields/AxTableField[Name=AssetId]/Mandatory=Yes',
    'Fields/AxTableField[Name=*Asset*]',
    'Fields/AxTableField[@i:type=AxTableFieldString]/Name=AssetId',
    '**/Mandatory',
    'fields/axtablefield[name=assetid]',
  ])('selects %s', async expression => {
    expect(pathMatches(await root, expression)).toBe(true);
  });

  it.each([
    'TitleField1=AssetId',
    'TitleField2',
    'Fields/AxTableField[Name=Name]/Mandatory',
    'Fields/AxTableField[Name=Asset]',
    'Indexes/AxTableIndex',
    '**/AllowDuplicates',
  ])('selects nothing for %s', async expression => {
    expect(pathMatches(await root, expression)).toBe(false);
  });

  it('keeps a slash or an equals sign inside a predicate', () => {
    const parsed = parsePath('A/B[Path=x/y]/C=1');

    expect(parsed.segments.map(s => s.name)).toEqual(['A', 'B', 'C']);
    expect(parsed.value?.test('1')).toBe(true);
  });

  it('refuses a path it cannot read instead of matching nothing', () => {
    expect(() => parsePath('Fields//Name')).toThrow(/Bad assertion path/);
    expect(() => parsePath('Fields/AxTableField[Name]')).toThrow(/Bad assertion path/);
  });

  it('does not let a commented-out line satisfy a source assertion', async () => {
    const source = sourceOf(await root);

    expect(source).toContain("return 'final';");
    expect(source).not.toContain('draft');
  });
});

describe('checkAssertions against a model folder', () => {
  let model: string;

  beforeAll(() => {
    model = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-assertions-'));
    fs.mkdirSync(path.join(model, 'AxTable'));
    fs.mkdirSync(path.join(model, 'AxLabelFile'));
    fs.writeFileSync(path.join(model, 'AxTable', 'ContosoEvalAsset.xml'), TABLE);
    fs.writeFileSync(path.join(model, 'AxTable', 'ContosoEvalAssetLine.xml'), TABLE);
    fs.writeFileSync(path.join(model, 'AxLabelFile', 'ContosoExt_en-US.xml'), '<AxLabelFile />');
  });

  afterAll(() => {
    fs.rmSync(model, { recursive: true, force: true });
  });

  const task = (extra: Partial<EvalTask>): EvalTask => ({
    id: 't', title: 't', instruction: 't', expect: [{ object: 'AxTable/*ContosoEvalAsset' }], ...extra,
  });

  it('passes when every assertion holds', async () => {
    const failures = await checkAssertions(task({
      expect: [{
        object: 'AxTable/*ContosoEvalAsset',
        has: ['TitleField1=Name'],
        lacks: ['TitleField2'],
        code: ["return 'final'"],
        codeLacks: ['draft'],
      }],
      absent: ['AxTable/*ContosoEvalGone'],
    }), model);

    expect(failures).toEqual([]);
  });

  it('names every assertion that does not hold', async () => {
    const failures = await checkAssertions(task({
      expect: [
        {
          object: 'AxTable/*ContosoEvalAsset',
          has: ['TitleField2'],
          lacks: ['TitleField1'],
          code: ['next\\s+insert'],
          codeLacks: ['final'],
        },
        { object: 'AxEnum/*ContosoEvalState' },
      ],
      absent: ['AxTable/*ContosoEvalAssetLine'],
    }), model);

    expect(failures).toHaveLength(6);
    expect(failures.join('\n')).toMatch(/AxEnum\/\*ContosoEvalState: not found/);
    expect(failures.join('\n')).toMatch(/must not exist, found ContosoEvalAssetLine\.xml/);
  });

  it.each([
    ['', 'EntityCategory=Master', []],
    ['<EntityCategory>Master</EntityCategory>', 'EntityCategory=Master', []],
    ['<EntityCategory>Document</EntityCategory>', 'EntityCategory=Master', ['missing']],
    ['<EntityCategory />', 'EntityCategory=Master', ['missing']],
    ['', 'EntityCategory=Document', ['missing']],
    ['', 'IsPublic=Yes', ['missing']],
    ['', 'EntityCategory', ['missing']],
    ['', 'EntityCategory=*', ['missing']],
    ['', 'NoSuchProperty=Master', ['missing']],
  ])('reads an absent property as its default and nothing else: %j has %s', async (element, has, expected) => {
    // Two runs of entity-security wrote the same entity; only the one whose last edit went
    // through the serializer lacked the element, and it failed.
    fs.mkdirSync(path.join(model, 'AxDataEntityView'), { recursive: true });
    fs.writeFileSync(path.join(model, 'AxDataEntityView', 'ContosoEvalEntity.xml'),
      `<AxDataEntityView><Name>ContosoEvalEntity</Name>${element}</AxDataEntityView>`);
    const object = 'AxDataEntityView/*ContosoEvalEntity';

    expect(await checkAssertions(task({ expect: [{ object, has: [has] }] }), model))
      .toEqual(expected.map(() => `${object}: missing ${has}`));
    expect(await checkAssertions(task({ expect: [{ object, lacks: [has] }] }), model))
      .toEqual(expected.length ? [] : [`${object}: must not have ${has}`]);
    fs.rmSync(path.join(model, 'AxDataEntityView'), { recursive: true });
  });

  it('refuses a glob that matches two objects rather than picking one', async () => {
    const failures = await checkAssertions(
      task({ expect: [{ object: 'AxTable/ContosoEvalAsset*' }] }), model);

    expect(failures[0]).toMatch(/ambiguous/);
  });

  it('allows a model prefix in front of a globbed name', () => {
    expect(findObjects(model, 'AxTable/*EvalAssetLine')).toHaveLength(1);
  });

  it('reports sandbox residue, ignoring label files', () => {
    expect(sandboxResidue(model).sort()).toEqual([
      'AxTable/ContosoEvalAsset.xml',
      'AxTable/ContosoEvalAssetLine.xml',
    ]);
  });
});
