/**
 * buildAxServiceXml / buildAxServiceGroupXml (src/tools/serviceXml.ts).
 *
 * Gap: eval case L3-custom-service-basic was blocked because d365fo_file's
 * objectType enum had no `service` / `service-group`, so a custom service could
 * not be created through the grounded tool path at all (findings from the
 * Contoso golden-capture run 2026-07-20).
 *
 * Element shapes here are pinned to the real AOT on the dev VM
 * (ApplicationSuite/Foundation/AxService/DimensionService.xml and
 * .../AxServiceGroup/FinancialDimensionServices.xml) — notably
 * <ServiceOperations>/<AxServiceOperation>, NOT the flat <Operations> list the
 * knowledge base used to claim.
 */

import { describe, it, expect } from 'vitest';
import {
  buildAxServiceXml, buildAxServiceGroupXml,
  addServiceOperation, removeServiceOperation,
} from '../../src/tools/xml/serviceXml';

describe('buildAxServiceXml', () => {
  it('emits the AOT element shape: Name, Class, ExternalName, ServiceOperations', () => {
    const xml = buildAxServiceXml('DemoNoteService', {
      serviceClass: 'DemoNoteLookupService',
      operations: ['lookup'],
    });
    expect(xml).toContain('<AxService xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(xml).toContain('<Name>DemoNoteService</Name>');
    expect(xml).toContain('<Class>DemoNoteLookupService</Class>');
    expect(xml).toContain('<ExternalName>DemoNoteService</ExternalName>');
    expect(xml).toContain('<AxServiceOperation>');
    expect(xml).toContain('<Method>lookup</Method>');
    // The flat <Operations> shape does not exist in any shipped AxService.
    expect(xml).not.toContain('<Operations>');
  });

  it('defaults Class and ExternalName to the service name', () => {
    const xml = buildAxServiceXml('DemoNoteService');
    expect(xml).toContain('<Class>DemoNoteService</Class>');
    expect(xml).toContain('<ExternalName>DemoNoteService</ExternalName>');
  });

  it('accepts `class` as an alias for serviceClass', () => {
    const xml = buildAxServiceXml('DemoNoteService', { class: 'DemoNoteLookupService' });
    expect(xml).toContain('<Class>DemoNoteLookupService</Class>');
  });

  it('keeps operation Name and Method distinct when both are given', () => {
    const xml = buildAxServiceXml('DemoNoteService', {
      operations: [{ name: 'LookupNote', method: 'lookup' }],
    });
    expect(xml).toContain('<Name>LookupNote</Name>');
    expect(xml).toContain('<Method>lookup</Method>');
  });

  it('writes EnableIdempotence and SubscriberAccessLevel/Read when asked', () => {
    const xml = buildAxServiceXml('DemoNoteService', {
      operations: [{ name: 'lookup', enableIdempotence: true, subscriberAccessLevelRead: 'Allow' }],
    });
    expect(xml).toContain('<EnableIdempotence>Yes</EnableIdempotence>');
    expect(xml).toContain('<Read>Allow</Read>');
  });

  it('orders operation children Name, EnableIdempotence, Method (deserializer is order-sensitive)', () => {
    const xml = buildAxServiceXml('DemoNoteService', {
      operations: [{ name: 'lookup', enableIdempotence: true }],
    });
    const name = xml.indexOf('<Name>lookup</Name>');
    const idem = xml.indexOf('<EnableIdempotence>');
    const method = xml.indexOf('<Method>');
    expect(name).toBeLessThan(idem);
    expect(idem).toBeLessThan(method);
  });

  it('emits optional Description/Namespace only when supplied', () => {
    const bare = buildAxServiceXml('DemoNoteService', { operations: ['lookup'] });
    expect(bare).not.toContain('<Description>');
    expect(bare).not.toContain('<Namespace>');

    const full = buildAxServiceXml('DemoNoteService', {
      description: '@SYS123',
      namespace: 'http://schemas.contoso.com/demo',
      operations: ['lookup'],
    });
    expect(full).toContain('<Description>@SYS123</Description>');
    expect(full).toContain('<Namespace>http://schemas.contoso.com/demo</Namespace>');
    // Name first, then alphabetical: Class, Description, ExternalName, Namespace.
    expect(full.indexOf('<Description>')).toBeLessThan(full.indexOf('<ExternalName>'));
    expect(full.indexOf('<ExternalName>')).toBeLessThan(full.indexOf('<Namespace>'));
  });

  it('emits a self-closing ServiceOperations when no operations are given', () => {
    expect(buildAxServiceXml('DemoNoteService')).toContain('<ServiceOperations />');
  });
});

describe('buildAxServiceGroupXml', () => {
  it('emits the AOT element shape with one AxServiceGroupService per member', () => {
    const xml = buildAxServiceGroupXml('DemoNoteServiceGroup', { services: ['DemoNoteService'] });
    expect(xml).toContain('<AxServiceGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(xml).toContain('<Name>DemoNoteServiceGroup</Name>');
    expect(xml).toContain('<AxServiceGroupService>\n\t\t\t<Name>DemoNoteService</Name>\n\t\t\t<Service>DemoNoteService</Service>');
  });

  it('honours the object form with a distinct entry name', () => {
    const xml = buildAxServiceGroupXml('DemoNoteServiceGroup', {
      services: [{ name: 'Notes', service: 'DemoNoteService' }],
    });
    expect(xml).toContain('<Name>Notes</Name>');
    expect(xml).toContain('<Service>DemoNoteService</Service>');
  });

  it('writes AutoDeploy from a boolean and places it before Services', () => {
    const xml = buildAxServiceGroupXml('DemoNoteServiceGroup', {
      autoDeploy: true,
      services: ['DemoNoteService'],
    });
    expect(xml).toContain('<AutoDeploy>Yes</AutoDeploy>');
    expect(xml.indexOf('<AutoDeploy>')).toBeLessThan(xml.indexOf('<Services>'));
  });

  it('omits AutoDeploy/Description when not supplied', () => {
    const xml = buildAxServiceGroupXml('DemoNoteServiceGroup', { services: ['DemoNoteService'] });
    expect(xml).not.toContain('<AutoDeploy>');
    expect(xml).not.toContain('<Description>');
  });

  it('emits a self-closing Services when the group is empty', () => {
    expect(buildAxServiceGroupXml('DemoNoteServiceGroup')).toContain('<Services />');
  });
});

/**
 * Caller-wiring hazard, same class as
 * the former eval case `L4-bridge-drops-data-entity-primarytable-fields-on-create`.
 *
 * `d365fo_file(create)` prefixes only `objectName` (DemoNoteService →
 * ContosoDemoNoteService). Cross-references inside `properties` are written
 * verbatim, so a caller that passes the BASE name gets a group pointing at a
 * service that does not exist — it deploys and resolves to nothing.
 *
 * Verbatim is the deliberate choice (a group may reference a Microsoft service
 * such as DimensionService, which must never be prefixed), so these tests pin
 * the behaviour rather than "fix" it; the d365fo_file properties schema carries
 * the matching warning.
 */
describe('service cross-references are written verbatim (never auto-prefixed)', () => {
  it('does not prefix serviceClass to match a prefixed service name', () => {
    const xml = buildAxServiceXml('ContosoDemoNoteService', { serviceClass: 'DemoNoteLookupService' });
    expect(xml).toContain('<Name>ContosoDemoNoteService</Name>');
    expect(xml).toContain('<Class>DemoNoteLookupService</Class>');
  });

  it('does not prefix services[].service inside a group', () => {
    const xml = buildAxServiceGroupXml('ContosoDemoNoteServiceGroup', { services: ['DemoNoteService'] });
    expect(xml).toContain('<Service>DemoNoteService</Service>');
    expect(xml).not.toContain('<Service>ContosoDemoNoteService</Service>');
  });

  it('passes a Microsoft service reference through untouched — why verbatim is correct', () => {
    const xml = buildAxServiceGroupXml('ContosoFinancialServices', { services: ['DimensionService'] });
    expect(xml).toContain('<Service>DimensionService</Service>');
  });
});

// ─── addServiceOperation ─────────────────────────────────────────────────────

/** Minimal AxService XML with one existing operation — the base for most tests. */
const BASE_SERVICE_XML = buildAxServiceXml('ContosoRentEquipmentService', {
  serviceClass: 'ContosoRentEquipmentService',
  operations: ['getEquipment'],
});

describe('addServiceOperation', () => {
  it('adds an operation to a service that already has one', () => {
    const result = addServiceOperation(BASE_SERVICE_XML, { operationName: 'createRental' });
    expect(result.kind).toBe('added');
    if (result.kind !== 'added') return;
    expect(result.xml).toContain('<Name>createRental</Name>');
    expect(result.xml).toContain('<Method>createRental</Method>');
    // Original operation must still be there.
    expect(result.xml).toContain('<Name>getEquipment</Name>');
    expect(result.added).toEqual({ operationName: 'createRental', methodName: 'createRental' });
  });

  it('defaults methodName to operationName', () => {
    const result = addServiceOperation(BASE_SERVICE_XML, { operationName: 'createRental' });
    expect(result.kind).toBe('added');
    if (result.kind !== 'added') return;
    expect(result.xml).toContain('<Method>createRental</Method>');
  });

  it('honours an explicit methodName distinct from operationName', () => {
    const result = addServiceOperation(BASE_SERVICE_XML, {
      operationName: 'CreateRental',
      methodName: 'create',
    });
    expect(result.kind).toBe('added');
    if (result.kind !== 'added') return;
    expect(result.xml).toContain('<Name>CreateRental</Name>');
    expect(result.xml).toContain('<Method>create</Method>');
    expect(result.added).toEqual({ operationName: 'CreateRental', methodName: 'create' });
  });

  it('is idempotent — returns already-present when the name exists (case-insensitive)', () => {
    const result = addServiceOperation(BASE_SERVICE_XML, { operationName: 'GETEQUIPMENT' });
    expect(result.kind).toBe('already-present');
    if (result.kind !== 'already-present') return;
    // Returns the original casing, not the caller's.
    expect(result.existing.operationName).toBe('getEquipment');
  });

  it('adds an operation to a service with a self-closing <ServiceOperations />', () => {
    const empty = buildAxServiceXml('ContosoRentEquipmentService');
    expect(empty).toContain('<ServiceOperations />');
    const result = addServiceOperation(empty, { operationName: 'getEquipment' });
    expect(result.kind).toBe('added');
    if (result.kind !== 'added') return;
    expect(result.xml).toContain('<Name>getEquipment</Name>');
    expect(result.xml).not.toContain('<ServiceOperations />');
    expect(result.xml).toContain('<ServiceOperations>');
  });

  it('adds an operation to a service with a paired-empty <ServiceOperations></ServiceOperations>', () => {
    const xml = BASE_SERVICE_XML.replace('<ServiceOperations />', '<ServiceOperations></ServiceOperations>');
    const result = addServiceOperation(xml, { operationName: 'getEquipment' });
    // BASE_SERVICE_XML already has getEquipment, so this tests the paired-empty path with
    // a different base; build a truly empty paired-empty form first.
    const emptyPaired = buildAxServiceXml('ContosoRentEquipmentService')
      .replace('<ServiceOperations />', '<ServiceOperations></ServiceOperations>');
    const r2 = addServiceOperation(emptyPaired, { operationName: 'getEquipment' });
    expect(r2.kind).toBe('added');
    if (r2.kind !== 'added') return;
    expect(r2.xml).toContain('<Name>getEquipment</Name>');
    expect(r2.xml).not.toContain('<ServiceOperations></ServiceOperations>');
  });

  it('places the new block inside <ServiceOperations>, not after it', () => {
    const result = addServiceOperation(BASE_SERVICE_XML, { operationName: 'createRental' });
    expect(result.kind).toBe('added');
    if (result.kind !== 'added') return;
    const open = result.xml.indexOf('<ServiceOperations>');
    const close = result.xml.indexOf('</ServiceOperations>');
    const newOp = result.xml.indexOf('<Name>createRental</Name>');
    expect(newOp).toBeGreaterThan(open);
    expect(newOp).toBeLessThan(close);
  });

  it('returns unsupported for an AxServiceGroup file', () => {
    const groupXml = buildAxServiceGroupXml('ContosoRentServiceGroup', { services: ['ContosoRentEquipmentService'] });
    expect(addServiceOperation(groupXml, { operationName: 'getEquipment' }).kind).toBe('unsupported');
  });
});

// ─── removeServiceOperation ──────────────────────────────────────────────────

describe('removeServiceOperation', () => {
  it('removes an existing operation by name', () => {
    const xml = buildAxServiceXml('ContosoRentEquipmentService', {
      operations: ['getEquipment', 'createRental'],
    });
    const result = removeServiceOperation(xml, { operationName: 'createRental' });
    expect(result.kind).toBe('removed');
    if (result.kind !== 'removed') return;
    expect(result.xml).not.toContain('<Name>createRental</Name>');
    expect(result.xml).toContain('<Name>getEquipment</Name>');
    expect(result.removed.operationName).toBe('createRental');
  });

  it('is case-insensitive on operationName', () => {
    const result = removeServiceOperation(BASE_SERVICE_XML, { operationName: 'GETEQUIPMENT' });
    expect(result.kind).toBe('removed');
    if (result.kind !== 'removed') return;
    // Returns the original casing from the file.
    expect(result.removed.operationName).toBe('getEquipment');
  });

  it('collapses <ServiceOperations> to self-closing when the last operation is removed', () => {
    const result = removeServiceOperation(BASE_SERVICE_XML, { operationName: 'getEquipment' });
    expect(result.kind).toBe('removed');
    if (result.kind !== 'removed') return;
    expect(result.xml).toContain('<ServiceOperations />');
    expect(result.xml).not.toContain('<Name>getEquipment</Name>');
  });

  it('returns not-found with the present list when the name does not exist', () => {
    const result = removeServiceOperation(BASE_SERVICE_XML, { operationName: 'nonExistent' });
    expect(result.kind).toBe('not-found');
    if (result.kind !== 'not-found') return;
    expect(result.present).toContain('getEquipment');
  });

  it('returns not-found with an empty list when <ServiceOperations> is empty', () => {
    const empty = buildAxServiceXml('ContosoRentEquipmentService');
    const result = removeServiceOperation(empty, { operationName: 'getEquipment' });
    expect(result.kind).toBe('not-found');
    if (result.kind !== 'not-found') return;
    expect(result.present).toHaveLength(0);
  });

  it('returns unsupported for an AxServiceGroup file', () => {
    const groupXml = buildAxServiceGroupXml('ContosoRentServiceGroup', { services: ['ContosoRentEquipmentService'] });
    expect(removeServiceOperation(groupXml, { operationName: 'getEquipment' }).kind).toBe('unsupported');
  });

  it('round-trips: add then remove leaves the XML unchanged', () => {
    const added = addServiceOperation(BASE_SERVICE_XML, { operationName: 'createRental' });
    expect(added.kind).toBe('added');
    if (added.kind !== 'added') return;
    const removed = removeServiceOperation(added.xml, { operationName: 'createRental' });
    expect(removed.kind).toBe('removed');
    if (removed.kind !== 'removed') return;
    expect(removed.xml).toBe(BASE_SERVICE_XML);
  });
});
