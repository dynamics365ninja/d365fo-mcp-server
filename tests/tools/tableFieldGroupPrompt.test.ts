/**
 * GroupPrompt on table fields: the caption a field shows inside a field group.
 *
 * Neither the bridge's AddField nor its ModifyField takes GroupPrompt, so it is written to
 * the XML by this server, the way AllowEdit / IgnoreEDTRelation are: after the bridge on
 * add-field, as an XML-only property on modify-field, and in the create writers. Element
 * order was checked against 335 shipped fields that carry a GroupPrompt (185 AxTable files,
 * no order deviating from FIELD_ELEMENT_ORDER).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const { bridgeAddField, bridgeModifyField, bridgeAddFieldModification } = vi.hoisted(() => ({
  bridgeAddField: vi.fn(),
  bridgeModifyField: vi.fn(),
  bridgeAddFieldModification: vi.fn(),
}));
vi.mock('../../src/bridge/index.js', async (orig) => ({
  ...(await orig<typeof import('../../src/bridge/index.js')>()),
  bridgeAddField,
  bridgeModifyField,
  bridgeAddFieldModification,
}));

import { modifyFieldOp } from '../../src/tools/write/dataEntityOps';
import { addField, addFieldModification } from '../../src/tools/write/ops/table/fields';
import {
  upsertTableFieldProperty, fieldPropertiesFromSpecs, applyFieldPropertyPatches, FIELD_ELEMENT_ORDER,
} from '../../src/tools/xml/tableFieldPropertyEdit';
import { buildAxTableFieldsXml } from '../../src/tools/xml/tableXml';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { findIgnoredParams, renderOpSpec } from '../../src/tools/specs/d365foFileOpSpecs';
import { renderEquivalentModifyCall } from '../../src/tools/write/createD365File';
import { LABEL_OP_PARAMS } from '../../src/tools/write/modifyD365File';

const field = (name: string, type: string, children: string[], u = '\t') =>
  `${u.repeat(2)}<AxTableField xmlns=""\n${u.repeat(3)}i:type="${type}">\n${u.repeat(3)}<Name>${name}</Name>\n` +
  children.map(c => `${u.repeat(3)}${c}\n`).join('') + `${u.repeat(2)}</AxTableField>\n`;

const table = (fields: string, root = 'AxTable', name = 'ContosoRentTable', u = '\t') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance">\n` +
  `${u}<Name>${name}</Name>\n${u}<FieldGroupExtensions />\n${u}<FieldGroups />\n${u}<FieldModifications />\n` +
  `${u}<Fields>\n${fields}${u}</Fields>\n</${root}>\n`;

/** The writers save CRLF without a trailing newline (normalizeD365Xml); compare on LF. */
const lf = (xml: string) => xml.replace(/\r\n/g, '\n').replace(/\n$/, '');
const readLf = async (file: string) => lf(await fs.readFile(file, 'utf-8'));

/** Child element names of one field, in file order. */
const childOrder = (raw: string, fieldName: string) => {
  const xml = raw.replace(/\r\n/g, '\n');
  const m = new RegExp(`<Name>${fieldName}</Name>\\n((?:[ \\t]+<\\w+[^\\n]*\\n)*?)[ \\t]+</AxTableField>`).exec(xml)!;
  return ['Name', ...[...m[1].matchAll(/^[ \t]+<(\w+)[ />]/gm)].map(x => x[1])];
};
const isCanonical = (order: string[]) => {
  const ranks = order.map(n => FIELD_ELEMENT_ORDER.indexOf(n as never));
  return ranks.every((r, i) => r >= 0 && (i === 0 || r > ranks[i - 1]));
};

describe('upsertTableFieldProperty GroupPrompt', () => {
  const xml = table(
    field('ServicePeriodFrom', 'AxTableFieldDate', ['<ExtendedDataType>FromDate</ExtendedDataType>', '<Label>@ContosoExt:ServicePeriodFrom</Label>']) +
    field('Other', 'AxTableFieldString', ['<ExtendedDataType>Name</ExtendedDataType>']),
  );

  it('inserts after ExtendedDataType and before Label', () => {
    const r = upsertTableFieldProperty(xml, 'ServicePeriodFrom', 'GroupPrompt', '@SYS4083');
    expect(r.ok).toBe(true);
    expect(childOrder(r.xml!, 'ServicePeriodFrom')).toEqual(['Name', 'ExtendedDataType', 'GroupPrompt', 'Label']);
    expect(r.xml).toContain('\t\t\t<GroupPrompt>@SYS4083</GroupPrompt>\n');
    expect(childOrder(r.xml!, 'Other')).toEqual(['Name', 'ExtendedDataType']);
  });

  it('replaces an existing GroupPrompt in place', () => {
    const once = upsertTableFieldProperty(xml, 'ServicePeriodFrom', 'GroupPrompt', '@SYS4083').xml!;
    const r = upsertTableFieldProperty(once, 'ServicePeriodFrom', 'GroupPrompt', '@SYS35856');
    expect(r.ok).toBe(true);
    expect(r.xml!.match(/<GroupPrompt>/g)).toHaveLength(1);
    expect(r.xml).toContain('<GroupPrompt>@SYS35856</GroupPrompt>');
    expect(childOrder(r.xml!, 'ServicePeriodFrom')).toEqual(['Name', 'ExtendedDataType', 'GroupPrompt', 'Label']);
  });

  it('an empty value removes the element, and nothing else', () => {
    const once = upsertTableFieldProperty(xml, 'ServicePeriodFrom', 'GroupPrompt', '@SYS4083').xml!;
    const r = upsertTableFieldProperty(once, 'ServicePeriodFrom', 'GroupPrompt', '');
    expect(r.ok).toBe(true);
    expect(r.message).toContain('removed');
    expect(r.xml).toBe(xml);
  });

  it('removing a GroupPrompt that is not set changes nothing', () => {
    const r = upsertTableFieldProperty(xml, 'ServicePeriodFrom', 'GroupPrompt', '  ');
    expect(r.ok).toBe(true);
    expect(r.xml).toBe(xml);
    expect(r.message).toContain('nothing to remove');
  });

  it('a self-closing <GroupPrompt /> is replaced, not duplicated', () => {
    const x = table(field('F', 'AxTableFieldString', ['<ExtendedDataType>Name</ExtendedDataType>', '<GroupPrompt />']));
    const r = upsertTableFieldProperty(x, 'F', 'GroupPrompt', '@SYS4083');
    expect(r.xml!.match(/GroupPrompt/g)).toHaveLength(2); // open + close tag of one element
  });

  it('escapes the value', () => {
    const r = upsertTableFieldProperty(xml, 'ServicePeriodFrom', 'GroupPrompt', 'From & to');
    expect(r.xml).toContain('<GroupPrompt>From &amp; to</GroupPrompt>');
  });

  it('keeps canonical order on an enum field that has AllowEdit, HelpText, IgnoreEDTRelation, Label and EnumType', () => {
    const x = table(field('ContosoStatus', 'AxTableFieldEnum', [
      '<AllowEdit>No</AllowEdit>', '<AssetClassification>Customer Content</AssetClassification>',
      '<ExtendedDataType>ContosoStatusEdt</ExtendedDataType>', '<HelpText>@ContosoExt:StatusHelp</HelpText>',
      '<IgnoreEDTRelation>Yes</IgnoreEDTRelation>', '<Label>@ContosoExt:Status</Label>', '<EnumType>NoYes</EnumType>',
    ]));
    const r = upsertTableFieldProperty(x, 'ContosoStatus', 'GroupPrompt', '@SYS4083');
    const order = childOrder(r.xml!, 'ContosoStatus');
    expect(order).toEqual([
      'Name', 'AllowEdit', 'AssetClassification', 'ExtendedDataType', 'GroupPrompt', 'HelpText',
      'IgnoreEDTRelation', 'Label', 'EnumType',
    ]);
    expect(isCanonical(order)).toBe(true);
  });

  it('on a field with only HelpText / Label / EnumType after it (the shipped InventNumGroup shape)', () => {
    const x = table(field('ContosoActivation', 'AxTableFieldEnum', [
      '<AssetClassification>Customer Content</AssetClassification>', '<ConfigurationKey>WHSandTMS</ConfigurationKey>',
      '<HelpText>@ContosoExt:H</HelpText>', '<Label>@ContosoExt:L</Label>', '<EnumType>NoYes</EnumType>',
    ]), 'AxTableExtension', 'InventNumGroup.ContosoExt');
    const order = childOrder(upsertTableFieldProperty(x, 'ContosoActivation', 'GroupPrompt', '@ContosoExt:G').xml!, 'ContosoActivation');
    expect(order).toEqual(['Name', 'AssetClassification', 'ConfigurationKey', 'GroupPrompt', 'HelpText', 'Label', 'EnumType']);
  });

  it('works in a two-space-indented file', () => {
    const x = table(field('F', 'AxTableFieldString', ['<ExtendedDataType>Name</ExtendedDataType>', '<Label>@X:L</Label>'], '  '), 'AxTable', 'T', '  ');
    const r = upsertTableFieldProperty(x, 'F', 'GroupPrompt', '@X:G');
    expect(r.xml).toContain('      <GroupPrompt>@X:G</GroupPrompt>\n      <Label>');
  });
});

describe('create: fields[].groupPrompt', () => {
  const spec = [
    { name: 'ContosoServicePeriodFrom', edt: 'FromDate', type: 'Date', label: '@ContosoExt:From', groupPrompt: '@SYS4083', allowEdit: false, ignoreEdtRelation: true },
    { name: 'ContosoNote', edt: 'Description' },
  ];

  it('the template writer puts GroupPrompt in canonical order', () => {
    const xml = buildAxTableFieldsXml(spec as any);
    const order = childOrder(xml, 'ContosoServicePeriodFrom');
    expect(order).toEqual(['Name', 'AllowEdit', 'ExtendedDataType', 'GroupPrompt', 'IgnoreEDTRelation', 'Label']);
    expect(xml).not.toMatch(/<Name>ContosoNote<\/Name>[\s\S]*GroupPrompt/);
  });

  it('the bridge path (fields written without it, then patched) gives the same XML as the template path', () => {
    const withPrompt = buildAxTableFieldsXml(spec as any);
    const withoutPrompt = buildAxTableFieldsXml(spec.map(({ groupPrompt: _g, ...f }) => f) as any);
    const patches = fieldPropertiesFromSpecs(spec as any).filter(p => p.prop === 'GroupPrompt');
    expect(patches).toEqual([{ field: 'ContosoServicePeriodFrom', prop: 'GroupPrompt', value: '@SYS4083' }]);
    const patched = applyFieldPropertyPatches(table(withoutPrompt.replace(/^\t<Fields>\n|\t<\/Fields>\n$/g, '')), patches);
    expect(patched.failed).toEqual([]);
    expect(patched.xml).toBe(table(withPrompt.replace(/^\t<Fields>\n|\t<\/Fields>\n$/g, '')));
  });

  it('a blank groupPrompt writes nothing', () => {
    expect(buildAxTableFieldsXml([{ name: 'F', edt: 'Name', groupPrompt: ' ' }] as any)).not.toContain('GroupPrompt');
    expect(fieldPropertiesFromSpecs([{ name: 'F', groupPrompt: '' }])).toEqual([]);
  });

  it('the table-extension template writer puts it between ExtendedDataType and Label', () => {
    const xml = XmlTemplateGenerator.generateAxTableExtensionXml('SalesLine.ContosoExt', {
      fields: [{ name: 'ContosoServicePeriodFrom', edt: 'FromDate', fieldType: 'AxTableFieldDate', label: '@ContosoExt:From', groupPrompt: '@SYS4083' }],
    });
    expect(childOrder(xml, 'ContosoServicePeriodFrom')).toEqual(['Name', 'ExtendedDataType', 'GroupPrompt', 'Label']);
  });

  it('the create→modify translation carries it as fieldGroupPrompt', () => {
    expect(renderEquivalentModifyCall('table', 'T', { properties: { fields: [{ name: 'F', edt: 'FromDate', groupPrompt: '@SYS4083' }] } }))
      .toContain('"fieldGroupPrompt":"@SYS4083"');
  });
});

describe('add-field / modify-field fieldGroupPrompt', () => {
  let dir: string;
  beforeEach(async () => {
    bridgeAddField.mockReset();
    bridgeModifyField.mockReset();
    bridgeAddFieldModification.mockReset();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gp-'));
  });
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  const write = async (name: string, xml: string) => {
    const f = path.join(dir, `${name}.xml`);
    await fs.writeFile(f, xml);
    return f;
  };
  /** The bridge's AddField, as far as the file is concerned: appends the field it was given. */
  const bridgeWritesField = (file: string, children: string[], type = 'AxTableFieldDate') =>
    bridgeAddField.mockImplementation(async (_b: unknown, _t: string, name: string) => {
      const xml = await fs.readFile(file, 'utf-8');
      await fs.writeFile(file, lf(xml).replace('\t</Fields>\n', `${field(name, type, children)}\t</Fields>\n`));
      return { success: true, message: `✅ Field '${name}' added via IMetaTableProvider.Update` };
    });
  const ctx = (objectType: string, objectName: string, actualFilePath: string, args: Record<string, unknown>) => ({
    objectType, objectName, actualFilePath, args, bridge: {} as any, symbolIndex: { getReadDb: () => { throw new Error('no index'); } },
    autoCorrect: true, autoCorrectNotes: [], preprefixFieldName: undefined,
  }) as any;

  for (const [objectType, root, name] of [['table', 'AxTable', 'ContosoRentTable'], ['table-extension', 'AxTableExtension', 'SalesLine.ContosoExt']] as const) {
    it(`add-field on a ${objectType} writes GroupPrompt after the bridge added the field`, async () => {
      const file = await write(name, table(field('Existing', 'AxTableFieldString', ['<ExtendedDataType>Name</ExtendedDataType>']), root, name));
      bridgeWritesField(file, ['<ExtendedDataType>FromDate</ExtendedDataType>', '<Label>@ContosoExt:From</Label>']);
      const out = await addField.run(ctx(objectType, name, file, {
        fieldName: 'ContosoServicePeriodFrom', fieldType: 'FromDate', fieldBaseType: 'Date',
        fieldLabel: '@ContosoExt:From', fieldGroupPrompt: '@SYS4083',
      }));
      expect('bridgeResult' in out && out.bridgeResult?.success).toBe(true);
      expect('bridgeResult' in out && out.bridgeResult?.message).toContain('GroupPrompt=@SYS4083');
      const xml = await fs.readFile(file, 'utf-8');
      expect(childOrder(xml, 'ContosoServicePeriodFrom')).toEqual(['Name', 'ExtendedDataType', 'GroupPrompt', 'Label']);
      expect(xml.match(/<GroupPrompt>/g)).toHaveLength(1);
      // The bridge itself is not asked for it: its AddField has no such parameter.
      expect(JSON.stringify(bridgeAddField.mock.calls[0])).not.toContain('@SYS4083');
    });
  }

  it('add-field of an enum field: GroupPrompt lands before EnumType', async () => {
    const file = await write('ContosoRentTable', table(''));
    bridgeWritesField(file, ['<Label>@ContosoExt:S</Label>', '<EnumType>NoYes</EnumType>'], 'AxTableFieldEnum');
    bridgeModifyField.mockResolvedValue({ success: true, message: 'enum set' });
    await addField.run(ctx('table', 'ContosoRentTable', file, { fieldName: 'ContosoActive', fieldEnumType: 'NoYes', fieldGroupPrompt: '@SYS4083' }));
    expect(childOrder(await fs.readFile(file, 'utf-8'), 'ContosoActive')).toEqual(['Name', 'GroupPrompt', 'Label', 'EnumType']);
  });

  it('add-field that skips an existing field does not change its GroupPrompt and says so', async () => {
    const before = table(field('ContosoFrom', 'AxTableFieldDate', ['<ExtendedDataType>FromDate</ExtendedDataType>']));
    const file = await write('ContosoRentTable', before);
    bridgeAddField.mockResolvedValue({ success: true, skipped: true, message: 'already exists' });
    const out = await addField.run(ctx('table', 'ContosoRentTable', file, { fieldName: 'ContosoFrom', fieldType: 'FromDate', fieldBaseType: 'Date', fieldGroupPrompt: '@SYS4083' }));
    expect('bridgeResult' in out && out.bridgeResult?.message).toContain('fieldGroupPrompt NOT applied');
    expect(await readLf(file)).toBe(lf(before));
  });

  it('add-field on a view or data entity is refused before anything is written', async () => {
    const file = await write('ContosoView', '<AxView>\n\t<Name>ContosoView</Name>\n</AxView>\n');
    const out = await addField.run(ctx('view', 'ContosoView', file, { fieldName: 'F', dataSource: 'DS', fieldGroupPrompt: '@SYS4083' }));
    expect('isError' in out && out.isError).toBe(true);
    expect(bridgeAddField).not.toHaveBeenCalled();
  });

  describe('modify-field', () => {
    const base = table(
      field('ContosoFrom', 'AxTableFieldDate', ['<AllowEdit>No</AllowEdit>', '<ExtendedDataType>FromDate</ExtendedDataType>', '<HelpText>@ContosoExt:H</HelpText>', '<IgnoreEDTRelation>Yes</IgnoreEDTRelation>', '<Label>@ContosoExt:From</Label>']),
      'AxTableExtension', 'SalesLine.ContosoExt',
    );

    it('adds, replaces and removes GroupPrompt without the bridge', async () => {
      const file = await write('SalesLine.ContosoExt', base);
      let r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'ContosoFrom', fieldGroupPrompt: '@SYS4083' });
      expect(r?.success).toBe(true);
      expect(bridgeModifyField).not.toHaveBeenCalled();
      let xml = await fs.readFile(file, 'utf-8');
      expect(childOrder(xml, 'ContosoFrom')).toEqual(['Name', 'AllowEdit', 'ExtendedDataType', 'GroupPrompt', 'HelpText', 'IgnoreEDTRelation', 'Label']);

      r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'ContosoFrom', fieldGroupPrompt: '@SYS35856' });
      expect(r?.success).toBe(true);
      xml = await fs.readFile(file, 'utf-8');
      expect(xml).toContain('<GroupPrompt>@SYS35856</GroupPrompt>');
      expect(xml.match(/<GroupPrompt>/g)).toHaveLength(1);

      r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'ContosoFrom', fieldGroupPrompt: '' });
      expect(r?.success).toBe(true);
      expect(r?.message).toContain('removed');
      expect(await readLf(file)).toBe(lf(base));
    });

    it('with fieldLabel: the bridge gets the label only, GroupPrompt goes to the XML', async () => {
      const file = await write('SalesLine.ContosoExt', base);
      bridgeModifyField.mockResolvedValue({ success: true, message: 'label set' });
      const r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'ContosoFrom', fieldLabel: '@ContosoExt:New', fieldGroupPrompt: '@SYS4083' });
      expect(r?.success).toBe(true);
      expect(bridgeModifyField.mock.calls[0][3]).toEqual({ label: '@ContosoExt:New' });
      expect(await fs.readFile(file, 'utf-8')).toContain('<GroupPrompt>@SYS4083</GroupPrompt>');
    });

    it('a BASE-table field of a table extension is refused, nothing written', async () => {
      const file = await write('SalesLine.ContosoExt', base);
      const r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'DeliveryName', fieldLabel: '@ContosoExt:L', fieldGroupPrompt: '@SYS4083' });
      expect(r?.success).toBe(false);
      expect(r?.message).toContain('base-table field');
      expect(bridgeModifyField).not.toHaveBeenCalled();
      expect(await readLf(file)).toBe(lf(base));
    });

    it('a data-entity field is refused', async () => {
      const file = await write('ContosoEntity', '<AxDataEntityView>\n\t<Name>ContosoEntity</Name>\n</AxDataEntityView>\n');
      const r = await modifyFieldOp({} as any, 'ContosoEntity', file, { fieldName: 'F', fieldGroupPrompt: '@SYS4083' });
      expect(r?.success).toBe(false);
      expect(r?.message).toContain('table and table-extension fields only');
    });

    it('fieldLabel="" removes the <Label> element without touching the bridge', async () => {
      const file = await write('SalesLine.ContosoExt', base);
      const r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'ContosoFrom', fieldLabel: '' });
      expect(r?.success).toBe(true);
      expect(bridgeModifyField).not.toHaveBeenCalled();
      expect(r?.message).toContain('removed');
      expect(await fs.readFile(file, 'utf-8')).not.toContain('<Label>');
    });

    it('fieldHelpText="" removes the <HelpText> element without touching the bridge', async () => {
      const file = await write('SalesLine.ContosoExt', base);
      const r = await modifyFieldOp({} as any, 'SalesLine.ContosoExt', file, { fieldName: 'ContosoFrom', fieldHelpText: '' });
      expect(r?.success).toBe(true);
      expect(bridgeModifyField).not.toHaveBeenCalled();
      expect(r?.message).toContain('removed');
      expect(await fs.readFile(file, 'utf-8')).not.toContain('<HelpText>');
    });

    it('fieldLabel="" and fieldHelpText="" also work on a plain AxTable (not an extension)', async () => {
      const plainBase = table(
        field('ContosoFrom', 'AxTableFieldDate', ['<AllowEdit>No</AllowEdit>', '<ExtendedDataType>FromDate</ExtendedDataType>', '<HelpText>@ContosoExt:H</HelpText>', '<Label>@ContosoExt:From</Label>']),
        'AxTable', 'ContosoRentTable',
      );
      const file = await write('ContosoRentTable', plainBase);
      bridgeModifyField.mockResolvedValue({ success: true, message: 'ok' });
      const rLabel = await modifyFieldOp({} as any, 'ContosoRentTable', file, { fieldName: 'ContosoFrom', fieldLabel: '' });
      expect(rLabel?.success).toBe(true);
      expect(bridgeModifyField).not.toHaveBeenCalled();
      expect(await fs.readFile(file, 'utf-8')).not.toContain('<Label>');
      await fs.writeFile(file, plainBase); // reset
      const rHelp = await modifyFieldOp({} as any, 'ContosoRentTable', file, { fieldName: 'ContosoFrom', fieldHelpText: '' });
      expect(rHelp?.success).toBe(true);
      expect(await fs.readFile(file, 'utf-8')).not.toContain('<HelpText>');
    });
  });

  it('add-field-modification refuses fieldGroupPrompt before writing the label', async () => {
    const out = await addFieldModification.run(ctx('table-extension', 'SalesLine.ContosoExt', '/nowhere.xml', {
      fieldName: 'DeliveryName', fieldLabel: '@ContosoExt:L', fieldGroupPrompt: '@SYS4083',
    }));
    expect('isError' in out && out.isError).toBe(true);
    expect(bridgeAddFieldModification).not.toHaveBeenCalled();
  });
});

describe('op-spec contract', () => {
  it('fieldGroupPrompt is a recognised add-field / modify-field parameter', () => {
    expect(findIgnoredParams('add-field', ['fieldName', 'fieldType', 'fieldGroupPrompt'])).toEqual([]);
    expect(findIgnoredParams('modify-field', ['fieldName', 'fieldGroupPrompt'])).toEqual([]);
  });
  it('raw text is turned into a label like fieldLabel (same auto-resolve list)', () => {
    expect(LABEL_OP_PARAMS.find(p => p.key === 'fieldGroupPrompt')?.nameKey).toBe('fieldName');
  });
  it('the op-spec text names it', () => {
    expect(renderOpSpec('add-field')).toContain('fieldGroupPrompt');
    expect(renderOpSpec('modify-field')).toContain('fieldGroupPrompt');
  });
});
