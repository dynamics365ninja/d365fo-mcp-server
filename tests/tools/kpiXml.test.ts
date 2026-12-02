/**
 * AxKPI generator. The old template wrote scalar <Measure>, <MeasureDimension>, <Goal>0</Goal>,
 * <GoalType> and <Trend> under Metadata.V6; none exist on AxKPI (6 shipped files: no default
 * namespace, scalars alphabetical after <Name>, then <Goal>, <Trends>, <Value> as objects).
 */
import { describe, it, expect } from 'vitest';
import { XmlTemplateGenerator } from '../../src/tools/xml/xmlTemplateGenerator';
import { findIgnoredKpiProperties } from '../../src/tools/xml/kpiXml';

describe('generateAxKpiXml', () => {
  const xml = XmlTemplateGenerator.generateAxKpiXml('ContosoRevenueKpi', {
    label: '@MyModel:Revenue', helpText: '@MyModel:RevenueHelp', measurement: 'ContosoMeasurements',
    measure: 'TotalRevenue', measureGroup: 'ContosoCharges', goalValue: 4000,
    scoringPattern: 'MoreIsBetter', refreshFrequency: 'TenMinutes', showStatus: 'No',
  });

  it('writes the shipped shape in platform order', () => {
    expect(xml).toContain('<AxKPI xmlns:i="http://www.w3.org/2001/XMLSchema-instance">');
    expect(xml).not.toMatch(/Metadata\.V\d/);
    const order = ['Name', 'HelpText', 'Label', 'Measurement', 'RefreshFrequency', 'ScoringPattern', 'ShowStatus', 'Goal', 'Value'];
    const pos = order.map(e => xml.search(new RegExp(`^\t<${e}>`, 'm')));
    expect(pos.every(p => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(xml).toContain('\t<Goal>\n\t\t<Value>4000</Value>\n\t\t<Ranges />\n\t</Goal>');
    expect(xml).toContain('<Measure>TotalRevenue</Measure>\n\t\t<MeasureGroup>ContosoCharges</MeasureGroup>');
  });

  it('writes none of the elements AxKPI does not have, and no @TODO label', () => {
    expect(xml).not.toMatch(/<(MeasureDimension|GoalType|Trend)>/);
    expect(xml).not.toMatch(/<Measure>[^<]*<\/Measure>\n\t<(Goal|Label)/);
    expect(XmlTemplateGenerator.generateAxKpiXml('ContosoK', {})).not.toContain('@TODO');
  });

  it('rejects an enum value that is not a platform member and lists unread keys', () => {
    expect(() => XmlTemplateGenerator.generateAxKpiXml('ContosoK', { scoringPattern: 'Best' })).toThrow();
    expect(findIgnoredKpiProperties({ label: 'x', dimension: 'y' })).toEqual(['dimension']);
  });
});
