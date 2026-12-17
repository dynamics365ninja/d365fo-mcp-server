/**
 * H-073: the element orders the writers kept by hand disagreed with the platform's, whose
 * reader drops an element out of turn, or a sibling of it, without an error. Live before the
 * fix: Modules added to a table lost ModifiedBy and ModifiedDateTime, Visible=No was lost
 * itself, and an EDT made from the template lost its Extends.
 */
import { describe, expect, it } from 'vitest';
import { applyMenuItemBpDefaults } from '../../src/tools/xml/menuItemBpDefaults';
import { ENTITY_TOP_LEVEL_ORDER } from '../../src/tools/xml/dataEntityViewEdit';
import { setObjectTags } from '../../src/tools/xml/tagsEdit';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { AX_TABLE_ELEMENT_ORDER, upsertAxTableProperty } from '../../src/utils/axTablePropertyOrder';
import { rootElementOrder } from '../../src/utils/rootElementOrder';

const inOrder = (xml: string, ...names: string[]) => {
  const at = names.map(n => xml.indexOf(`<${n}>`));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

describe('the element order of a root', () => {
  it('a table property goes between the right neighbours', () => {
    const table = '<AxTable>\n\t<Name>ContosoT</Name>\n\t<CacheLookup>Found</CacheLookup>\n\t<ModifiedBy>Yes</ModifiedBy>\n\t<ModifiedDateTime>Yes</ModifiedDateTime>\n\t<Fields />\n</AxTable>\n';
    inOrder(upsertAxTableProperty(table, 'Modules', 'Retail')!, 'ModifiedBy', 'ModifiedDateTime', 'Modules');
    inOrder(upsertAxTableProperty(table, 'Visible', 'No')!, 'Name', 'Visible', 'CacheLookup');
    inOrder(upsertAxTableProperty(table, 'SingularLabel', '@SYS1')!, 'SingularLabel', 'CacheLookup');
  });

  it('an EDT template writes Extends ahead of Label', () => {
    inOrder(XmlTemplateGenerator.generate('edt', 'ContosoE', undefined, { extends: 'Name', label: '@SYS1' }), 'Name', 'Extends', 'Label');
  });

  it('SubscriberAccessLevel of an action item stands ahead of StateMachine', () => {
    const xml = '<?xml version="1.0" encoding="utf-8"?>\n<AxMenuItemAction xmlns="Microsoft.Dynamics.AX.Metadata.V1">\n\t<Name>ContosoA</Name>\n\t<Object>ContosoA</Object>\n\t<ObjectType>Class</ObjectType>\n\t<StateMachine>Claim</StateMachine>\n</AxMenuItemAction>\n';
    inOrder(applyMenuItemBpDefaults(xml, {}).xml, 'SubscriberAccessLevel', 'StateMachine');
  });

  it('the Tags of a view stand ahead of the properties of its second group', () => {
    const r: any = setObjectTags('<AxView>\n\t<Name>ContosoV</Name>\n\t<IsPublic>Yes</IsPublic>\n\t<Fields />\n</AxView>\n', 'Contoso');
    inOrder(r.xml, 'Tags', 'IsPublic');
  });

  it('has one source', () => {
    expect(ENTITY_TOP_LEVEL_ORDER).toEqual(rootElementOrder('AxDataEntityView'));
    expect(rootElementOrder('AxTable')!.slice(-AX_TABLE_ELEMENT_ORDER.length)).toEqual([...AX_TABLE_ELEMENT_ORDER]);
  });
});
