/**
 * <AxSecurityDataEntityMethodPermission>: the Invoke grant a privilege gives on a
 * data entity's methods (OData actions), through create's entityMethods and
 * add-data-entity-permission's entityMethods.
 *
 * Shape from the shipped privileges that carry one (BusinessEventsSubscribe,
 * CustomApiEntityView): <Methods> follows <Fields> inside the entity permission, each
 * method permission is Grant then Name, and 529 of the 562 shipped grants are the
 * full Correct+Create+Delete+Invoke+Read+Update block.
 */
import { describe, it, expect } from 'vitest';
import {
  addDataEntityPermission,
  buildAxSecurityPrivilegeXml,
  normalizeEntityMethods,
} from '../../src/tools/xml/securityPrivilegeXml';

const SHIPPED_METHOD = `\t\t\t<Methods>
\t\t\t\t<AxSecurityDataEntityMethodPermission>
\t\t\t\t\t<Grant>
\t\t\t\t\t\t<Correct>Allow</Correct>
\t\t\t\t\t\t<Create>Allow</Create>
\t\t\t\t\t\t<Delete>Allow</Delete>
\t\t\t\t\t\t<Invoke>Allow</Invoke>
\t\t\t\t\t\t<Read>Allow</Read>
\t\t\t\t\t\t<Update>Allow</Update>
\t\t\t\t\t</Grant>
\t\t\t\t\t<Name>postRental</Name>
\t\t\t\t</AxSecurityDataEntityMethodPermission>
\t\t\t</Methods>
`;

describe('create: entityMethods', () => {
  it('writes the shipped method permission shape after <Fields />', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity', entityMethods: ['postRental'] });
    expect(xml).toContain(`<Name>ContosoRentEntity</Name>\n\t\t\t<Fields />\n${SHIPPED_METHOD}\t\t</AxSecurityDataEntityPermission>`);
    // The entity's own grant stays what accessLevel says.
    expect(xml).toMatch(/<AxSecurityDataEntityPermission>\s*<Grant>\s*<Read>Allow<\/Read>\s*<\/Grant>/);
  });

  it('keeps <Methods /> when no method is asked', () => {
    expect(buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity' })).toContain('<Methods />');
  });

  it('refuses entityMethods without dataEntity', () => {
    expect(() => buildAxSecurityPrivilegeXml('ContosoRentView', { entityMethods: ['postRental'] })).toThrow(/needs properties\.dataEntity/);
  });

  it('refuses a name that is not an identifier', () => {
    expect(() => buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity', entityMethods: ['post-rental'] }))
      .toThrow(/not a method name/);
  });
});

describe('normalizeEntityMethods', () => {
  it('accepts a list or a comma string, trims and drops duplicates case-insensitively', () => {
    expect(normalizeEntityMethods(['a', ' b ', 'A'])).toEqual({ methods: ['a', 'b'] });
    expect(normalizeEntityMethods('a, b')).toEqual({ methods: ['a', 'b'] });
    expect(normalizeEntityMethods(undefined)).toEqual({ methods: [] });
    expect(normalizeEntityMethods(['1x'])).toEqual({ bad: '1x' });
  });
});

describe('addDataEntityPermission: methods', () => {
  const base = buildAxSecurityPrivilegeXml('ContosoRentView');

  it('adds a new entity with its methods', () => {
    const r = addDataEntityPermission(base, { entityName: 'ContosoRentEntity', methods: ['postRental'] });
    expect(r.kind).toBe('added');
    if (r.kind !== 'added') return;
    expect(r.xml).toContain(SHIPPED_METHOD);
    expect(r.added.methods).toEqual(['postRental']);
  });

  it('fills <Methods /> of an existing entity, leaving its grant alone', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity', accessLevel: 'maintain' });
    const r = addDataEntityPermission(xml, { entityName: 'contosorententity', methods: ['postRental'] });
    expect(r.kind).toBe('methods-added');
    if (r.kind !== 'methods-added') return;
    expect(r.xml).toContain(`<Fields />\n${SHIPPED_METHOD}`);
    expect(r.xml).not.toContain('<Methods />');
    expect(r.xml.replace(SHIPPED_METHOD, '\t\t\t<Methods />\n')).toBe(xml);
  });

  it('appends to a populated <Methods> and skips the ones already there', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity', entityMethods: ['postRental'] });
    const r = addDataEntityPermission(xml, { entityName: 'ContosoRentEntity', methods: ['POSTRENTAL', 'cancelRental'] });
    expect(r.kind).toBe('methods-added');
    if (r.kind !== 'methods-added') return;
    expect(r.added).toEqual({ entityName: 'ContosoRentEntity', methods: ['cancelRental'], skipped: ['POSTRENTAL'] });
    const names = [...r.xml.matchAll(/<AxSecurityDataEntityMethodPermission>[\s\S]*?<Name>(\w+)<\/Name>/g)].map(m => m[1]);
    expect(names).toEqual(['postRental', 'cancelRental']);
    expect(r.xml).toMatch(/<\/AxSecurityDataEntityMethodPermission>\n\t\t\t<\/Methods>\n\t\t<\/AxSecurityDataEntityPermission>/);
  });

  it('changes the entity grant and adds the methods in one call when accessLevel differs', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity' });
    const r = addDataEntityPermission(xml, { entityName: 'ContosoRentEntity', accessLevel: 'maintain', methods: ['postRental'] });
    expect(r.kind).toBe('methods-added');
    if (r.kind !== 'methods-added') return;
    expect(r.grant).toEqual({ from: 'Read', to: 'Correct+Create+Delete+Read+Update' });
    expect(r.xml).toContain(`<Fields />\n${SHIPPED_METHOD}`);
    expect(r.xml).toMatch(/<AxSecurityDataEntityPermission>\s*<Grant>\s*<Correct>Allow<\/Correct>/);
    // The method permission keeps its own full grant.
    expect(r.xml.match(/<Invoke>Allow<\/Invoke>/g)).toHaveLength(1);
  });

  it('changes only the entity grant when every method is already there', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity', entityMethods: ['postRental'] });
    const r = addDataEntityPermission(xml, { entityName: 'ContosoRentEntity', accessLevel: 'maintain', methods: ['postRental'] });
    expect(r.kind).toBe('grant-updated');
    if (r.kind !== 'grant-updated') return;
    expect(r.xml).toContain(SHIPPED_METHOD);
  });

  it('is a no-op when every method is already granted', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity', entityMethods: ['postRental'] });
    const r = addDataEntityPermission(xml, { entityName: 'ContosoRentEntity', methods: ['postRental'] });
    expect(r).toEqual({ kind: 'already-present', existing: { entityName: 'ContosoRentEntity', methods: ['postRental'] } });
  });

  it('places <Methods> after <Fields> on a hand-written permission without one', () => {
    const xml = buildAxSecurityPrivilegeXml('ContosoRentView', { dataEntity: 'ContosoRentEntity' }).replace('\t\t\t<Methods />\n', '');
    const r = addDataEntityPermission(xml, { entityName: 'ContosoRentEntity', methods: ['postRental'] });
    expect(r.kind).toBe('methods-added');
    if (r.kind !== 'methods-added') return;
    expect(r.xml).toContain(`<Fields />\n${SHIPPED_METHOD}\t\t</AxSecurityDataEntityPermission>`);
  });
});
