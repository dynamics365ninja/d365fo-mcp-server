/**
 * H-028: the create contract names every property its generator reads. Eight types (report, menu,
 * configuration-key, …) answered "takes no extra `properties`" while their generator read some.
 */
import { describe, expect, it } from 'vitest';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { renderCreatePropertySpec } from '../../src/tools/specs/d365foFileOpSpecs';

/** Read, and deliberately not offered: second spellings, and what the create path fills in itself. */
const NOT_OFFERED: Record<string, string[]> = {
  table: ['methods', 'tags'],
  form: ['dataSourceTable', 'table'],
  view: ['queryRootDataSource', 'queryXml'],
  'data-entity': ['sourceCode'],
  'menu-item-display': ['targetObject', 'targetType'],
  'menu-item-action': ['targetObject', 'targetType'],
  'menu-item-output': ['targetObject', 'targetType'],
  tile: ['tileType'],
  resource: ['__modelStore'],
};

const TYPES = [
  'class', 'table', 'enum', 'form', 'query', 'view', 'data-entity', 'report', 'map', 'edt', 'edt-extension', 'table-extension',
  'form-extension', 'data-entity-extension', 'enum-extension', 'menu-item-display', 'menu-item-action', 'menu-item-output', 'menu',
  'security-privilege', 'security-duty', 'security-role', 'security-policy', 'business-event', 'tile', 'kpi', 'service', 'service-group',
  'macro', 'configuration-key', 'aggregate-measurement', 'license-code', 'workflow-category', 'workflow-type', 'workflow-approval',
  'form-part', 'cue', 'cue-group', 'resource',
];

function keysRead(objectType: string): string[] {
  const read = new Set<string>();
  const properties = new Proxy({}, { get: (_, key) => { if (typeof key === 'string') read.add(key); return undefined; } });
  try {
    XmlTemplateGenerator.generate(objectType, 'ContosoX', undefined, properties as Record<string, unknown>);
  } catch {
    // Refused for a missing required property: what was read up to there still counts.
  }
  return [...read];
}

describe('create contract names what the generator reads', () => {
  it.each(TYPES)('%s', objectType => {
    const audit = ['created', 'modified'].flatMap(who => ['By', 'DateTime', 'TransactionId'].map(what => who + what)).join(' ');
    const spec = renderCreatePropertySpec(objectType).replace('created|modified + By|DateTime|TransactionId', audit).toLowerCase();
    const missing = keysRead(objectType).filter(k => !NOT_OFFERED[objectType]?.includes(k) && !spec.includes(k.toLowerCase()));
    expect(missing).toEqual([]);
  });

  it('a type whose generator reads nothing says so', () => {
    expect(keysRead('form-extension')).toEqual([]);
    expect(renderCreatePropertySpec('form-extension')).toContain('takes no extra');
    expect(renderCreatePropertySpec('configuration-key')).not.toContain('takes no extra');
  });
});
